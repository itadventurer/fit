/**
 * GitLab Remote Vault
 *
 * Implements RemoteVault for GitLab projects. Mirrors RemoteGitHubVault's behavior against
 * GitLab's REST API.
 *
 * Key differences from GitHub:
 * - Writes use GitLab's single "commit with actions" endpoint (one call creates/updates/
 *   deletes all files in one commit) instead of GitHub's blob/tree/commit/ref sequence.
 * - GitLab does not return per-file blob SHAs from a commit, so applyChanges re-reads the
 *   tree afterwards to get authoritative SHAs (also keeps encryption handling simple).
 * - File state (path -> blob SHA) is identical: GitLab's tree entry `id` is the git blob
 *   SHA, the same value LocalVault and RemoteGitHubVault use.
 *
 * GitLab exposes no root tree SHA; the treeSha in results is a placeholder (consumers use
 * commitSha and state, never treeSha, for remote vaults).
 */

import { LocalStores } from "@/localStores";
import { base64ToArrayBuffer } from "obsidian";
import { ApplyChangesResult, RemoteVault, VaultReadResult } from "./vault";
import { FileChange, FileStates } from "./util/changeTracking";
import { BlobSha, CommitSha, TreeSha, computeGitBlobSha } from "./util/hashing";
import { Content, FileContent } from "./util/contentEncoding";
import { GitLabApi, projectId } from "./remotes/gitlabApi";
import { HttpClient, obsidianHttpClient } from "./remotes/gitlabHttp";
import * as Encryption from "./encryption";

interface GitLabTreeEntry {
	id: string;      // git blob SHA (for type "blob")
	path: string;
	type: "blob" | "tree";
}

interface GitLabBlob {
	content: string; // always base64 from GitLab
	encoding: string;
}

interface GitLabBranch {
	commit: { id: string };
}

interface GitLabCommitResult {
	id: string;
}

type CommitAction = {
	action: "create" | "update" | "delete";
	file_path: string;
	content?: string;
	encoding?: "text" | "base64";
};

export class RemoteGitLabVault implements RemoteVault {
	private api: GitLabApi;
	private projectId: string;
	private owner: string;
	private repo: string;
	private branch: string;
	private deviceName: string;

	private latestKnownCommitSha: CommitSha | null = null;
	private latestKnownState: FileStates | null = null;

	constructor(
		pat: string,
		owner: string,
		repo: string,
		branch: string,
		deviceName: string,
		baseUrl: string,
		http: HttpClient = obsidianHttpClient,
	) {
		this.api = new GitLabApi(pat, baseUrl, http);
		this.owner = owner;
		this.repo = repo;
		this.branch = branch;
		this.deviceName = deviceName;
		this.projectId = projectId(owner, repo);
	}

	// ===== Accessors =====

	getOwner(): string {
		return this.owner;
	}

	getRepo(): string {
		return this.repo;
	}

	getBranch(): string {
		return this.branch;
	}

	shouldTrackState(_path: string): boolean {
		return true;
	}

	// ===== Read Operations =====

	async readFromSource(ignoreCache: boolean = false): Promise<VaultReadResult<"remote">> {
		const commitSha = await this.getLatestCommitSha();

		if (!ignoreCache && commitSha === this.latestKnownCommitSha && this.latestKnownState !== null) {
			return { state: { ...this.latestKnownState }, commitSha, treeSha: placeholderTreeSha(commitSha) };
		}

		const state = await this.buildStateFromTree();
		this.latestKnownCommitSha = commitSha;
		this.latestKnownState = state;
		return { state: { ...state }, commitSha, treeSha: placeholderTreeSha(commitSha) };
	}

	async readFileContent(path: string): Promise<FileContent> {
		if (this.latestKnownState === null) {
			throw new Error(
				`Remote repository state not yet loaded. Cannot read file '${path}'. ` +
				`Sync operation should call readFromSource() first.`,
			);
		}

		const blobSha = this.latestKnownState[path];
		if (!blobSha) {
			throw new Error(
				`File '${path}' does not exist in remote repository ` +
				`(commit ${this.latestKnownCommitSha || "unknown"} on ${this.owner}/${this.repo}).`,
			);
		}

		const res = await this.api.request(
			"GET",
			`/projects/${this.projectId}/repository/blobs/${blobSha}`,
			{ notFoundSubject: `Blob '${blobSha}'` },
		);
		const blob = res.json as GitLabBlob;
		let content = blob.content;
		if (Encryption.isEnabled()) {
			content = await Encryption.decryptContent(content);
		}
		return FileContent.fromBase64(content);
	}

	// ===== Write Operations =====

	async applyChanges(
		filesToWrite: Array<{ path: string, content: FileContent }>,
		filesToDelete: Array<string>,
		_options?: { clashPaths?: Set<string> },
	): Promise<ApplyChangesResult<"remote">> {
		const { state: currentState, commitSha: parentCommitSha, treeSha: parentTreeSha } = await this.readFromSource();

		const actions: CommitAction[] = [];
		const changes: FileChange[] = [];
		// GitLab's commit response has no per-file blob SHAs, so we compute the new state
		// locally: the stored blob's git SHA is derived from the exact bytes we upload.
		const newState: FileStates = { ...currentState };

		for (const { path, content } of filesToWrite) {
			const existing = path in currentState;
			const { file_path, content: payload, encoding, blobSha } = await this.buildFileAction(path, content);
			actions.push({ action: existing ? "update" : "create", file_path, content: payload, encoding });
			changes.push({ path, type: existing ? "MODIFIED" : "ADDED" });
			newState[path] = blobSha;
		}

		for (const path of filesToDelete) {
			// Skip deletion if the file doesn't exist on remote (matches RemoteGitHubVault)
			if (!(path in currentState)) continue;
			actions.push({ action: "delete", file_path: await this.remotePath(path) });
			changes.push({ path, type: "REMOVED" });
			delete newState[path];
		}

		if (actions.length === 0) {
			return { changes: [], commitSha: parentCommitSha, treeSha: parentTreeSha, newState: currentState };
		}

		const res = await this.api.request(
			"POST",
			`/projects/${this.projectId}/repository/commits`,
			{
				body: {
					branch: this.branch,
					commit_message: `Commit from ${this.deviceName} on ${new Date().toLocaleString()}`,
					actions,
				},
				notFoundSubject: `Project '${this.owner}/${this.repo}' or branch '${this.branch}'`,
			},
		);
		const newCommitSha = (res.json as GitLabCommitResult).id as CommitSha;

		this.latestKnownCommitSha = newCommitSha;
		this.latestKnownState = newState;

		return {
			changes,
			commitSha: newCommitSha,
			treeSha: placeholderTreeSha(newCommitSha),
			newState,
		};
	}

	async clear(): Promise<LocalStores | null> {
		const { state } = await this.readFromSource(true);
		const paths = Object.keys(state);
		if (paths.length === 0) return null;

		const actions: CommitAction[] = await Promise.all(
			paths.map(async (path) => ({
				action: "delete" as const,
				file_path: await this.remotePath(path),
			})),
		);

		const res = await this.api.request(
			"POST",
			`/projects/${this.projectId}/repository/commits`,
			{
				body: {
					branch: this.branch,
					commit_message: `Clear vault from ${this.deviceName} on ${new Date().toLocaleString()}`,
					actions,
				},
			},
		);
		const newCommitSha = (res.json as GitLabCommitResult).id as CommitSha;
		this.latestKnownCommitSha = newCommitSha;
		this.latestKnownState = {};

		return {
			localShas: {},
			lastFetchedCommitSha: newCommitSha,
			lastFetchedRemoteShas: {},
		};
	}

	// ===== Internals =====

	private async getLatestCommitSha(): Promise<CommitSha> {
		const res = await this.api.request(
			"GET",
			`/projects/${this.projectId}/repository/branches/${encodeURIComponent(this.branch)}`,
			{ notFoundSubject: `Project '${this.owner}/${this.repo}' or branch '${this.branch}'` },
		);
		return (res.json as GitLabBranch).commit.id as CommitSha;
	}

	private async buildStateFromTree(): Promise<FileStates> {
		const entries = await this.api.paginated<GitLabTreeEntry>(
			`/projects/${this.projectId}/repository/tree`,
			{ recursive: "true", ref: this.branch, per_page: "100" },
		);

		const state: FileStates = {};
		for (const entry of entries) {
			if (entry.type !== "blob" || !entry.path || !entry.id) continue;
			const path = Encryption.isEnabled() ? await Encryption.decryptPath(entry.path) : entry.path;
			state[path] = entry.id as BlobSha;
		}
		return state;
	}

	/**
	 * Build the GitLab commit action fields plus the git blob SHA of the bytes that will be
	 * stored. Without encryption that SHA is computed from the original file bytes; with
	 * encryption it's computed from the encrypted payload actually uploaded.
	 */
	private async buildFileAction(
		path: string,
		content: FileContent,
	): Promise<{ file_path: string, content: string, encoding: "text" | "base64", blobSha: BlobSha }> {
		const raw = content.toRaw();
		let payload: string = raw.content;
		let encoding: "text" | "base64" = raw.encoding === "base64" ? "base64" : "text";

		if (Encryption.isEnabled()) {
			if (encoding === "text") {
				payload = Content.encodeToBase64(payload);
				encoding = "base64";
			}
			payload = await Encryption.encryptContent(payload);
		}

		const storedBytes = Encryption.isEnabled()
			? new Uint8Array(base64ToArrayBuffer(payload))
			: content.toBytes();
		const blobSha = await computeGitBlobSha(storedBytes);

		return { file_path: await this.remotePath(path), content: payload, encoding, blobSha };
	}

	/** The path as stored on the remote — encrypted when encryption is enabled. */
	private async remotePath(path: string): Promise<string> {
		return Encryption.isEnabled() ? await Encryption.encryptPath(path) : path;
	}
}

/**
 * GitLab has no root tree SHA. Remote-vault consumers only use commitSha and state, so we
 * surface the commit SHA where the type requires a treeSha.
 */
function placeholderTreeSha(commitSha: CommitSha): TreeSha {
	return commitSha as unknown as TreeSha;
}

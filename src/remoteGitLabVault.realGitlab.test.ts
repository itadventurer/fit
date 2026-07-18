/**
 * Integration test against a real GitLab instance.
 *
 * Skipped unless GITLAB_IT_TOKEN (and owner/repo) are provided, so it never runs in CI.
 * It exercises GitLabConnection and RemoteGitLabVault end-to-end through a fetch-based
 * HttpClient — the same code paths production uses via Obsidian's requestUrl.
 *
 * Required env:
 *   GITLAB_IT_TOKEN     PAT with api scope
 *   GITLAB_IT_OWNER     namespace full path (e.g. "claude")
 *   GITLAB_IT_REPO      project path (e.g. "fit-gitlab-test")
 * Optional env:
 *   GITLAB_IT_BASEURL   default "https://gitlab.com"
 *   GITLAB_IT_BRANCH    default "main"
 *
 * Note: the target project's branch is emptied by clear() during the run.
 */

import { describe, it, expect, beforeAll } from "vitest";
import { GitLabConnection } from "./remotes/gitlabConnection";
import { RemoteGitLabVault } from "./remoteGitLabVault";
import { HttpClient, parseJson } from "./remotes/gitlabHttp";
import { FileContent } from "./util/contentEncoding";
import * as Encryption from "./encryption";

const token = process.env.GITLAB_IT_TOKEN;
const owner = process.env.GITLAB_IT_OWNER;
const repo = process.env.GITLAB_IT_REPO;
const baseUrl = process.env.GITLAB_IT_BASEURL ?? "https://gitlab.com";
const branch = process.env.GITLAB_IT_BRANCH ?? "main";

const fetchHttp: HttpClient = async ({ url, method = "GET", headers, body }) => {
	const res = await fetch(url, { method, headers, body });
	const text = await res.text();
	const h: Record<string, string> = {};
	res.headers.forEach((v, k) => { h[k] = v; });
	return { status: res.status, headers: h, text, json: parseJson(text) };
};

describe.skipIf(!token || !owner || !repo)("RemoteGitLabVault (real GitLab)", () => {
	const dir = `fit-it-${Date.now()}`;
	const fileA = `${dir}/a.md`;
	const fileB = `${dir}/b.md`;

	let connection: GitLabConnection;
	let vault: RemoteGitLabVault;

	beforeAll(() => {
		// Disable encryption (no plugin instance in this test).
		Encryption.init({ settings: { encryptionPassword: "" } } as never);
		connection = new GitLabConnection(token as string, baseUrl, fetchHttp);
		vault = new RemoteGitLabVault(token as string, owner as string, repo as string, branch, "it-device", baseUrl, fetchHttp);
	});

	it("authenticates and discovers owner/repo/branch", async () => {
		const user = await connection.getAuthenticatedUser();
		expect(user.owner).toBeTruthy();

		const owners = await connection.getAccessibleOwners();
		expect(owners).toContain(owner);

		const repos = await connection.getReposForOwner(owner as string);
		expect(repos).toContain(repo);

		const branches = await connection.getBranches(owner as string, repo as string);
		expect(branches).toContain(branch);
	});

	it("creates, reads, updates and deletes files in a single commit each", async () => {
		const created = await vault.applyChanges(
			[
				{ path: fileA, content: FileContent.fromPlainText("hello A") },
				{ path: fileB, content: FileContent.fromPlainText("hello B") },
			],
			[],
		);
		expect(created.changes.map(c => c.type).sort()).toEqual(["ADDED", "ADDED"]);
		expect(created.newState[fileA]).toBeTruthy();
		expect(created.newState[fileB]).toBeTruthy();

		// readFileContent uses the state from the last readFromSource/applyChanges.
		const contentA = await vault.readFileContent(fileA);
		expect(contentA.toPlainText()).toBe("hello A");

		const updated = await vault.applyChanges(
			[{ path: fileA, content: FileContent.fromPlainText("hello A v2") }],
			[fileB],
		);
		expect(updated.changes).toContainEqual({ path: fileA, type: "MODIFIED" });
		expect(updated.changes).toContainEqual({ path: fileB, type: "REMOVED" });
		expect(updated.newState[fileB]).toBeUndefined();

		const fresh = await vault.readFromSource(true);
		expect(fresh.state[fileA]).toBeTruthy();
		expect(fresh.state[fileB]).toBeUndefined();
		expect((await vault.readFileContent(fileA)).toPlainText()).toBe("hello A v2");
	});

	it("clear() empties the branch", async () => {
		const result = await vault.clear();
		// Non-null when there was something to delete.
		expect(result).not.toBeNull();
		const after = await vault.readFromSource(true);
		expect(Object.keys(after.state)).toHaveLength(0);
	});
});

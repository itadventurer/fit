import { describe, it, expect, beforeAll } from "vitest";
import { RemoteGitLabVault } from "./remoteGitLabVault";
import { HttpClient, HttpResponse } from "./remotes/gitlabHttp";
import { FileContent } from "./util/contentEncoding";
import { computeGitBlobSha } from "./util/hashing";
import * as Encryption from "./encryption";

function json(body: unknown, headers: Record<string, string> = {}): HttpResponse {
	return { status: 200, headers, text: JSON.stringify(body), json: body };
}

interface FakeOpts {
	commitId?: string;
	tree?: Array<{ path: string; id: string }>;
	blobs?: Record<string, { content: string; encoding: string }>;
}

/** In-memory GitLab commits/tree/blob endpoints; records POST bodies for assertions. */
function makeFake(opts: FakeOpts = {}) {
	const posts: Array<{ branch: string; commit_message: string; actions: Array<Record<string, string>> }> = [];
	const commitId = opts.commitId ?? "c0";
	const http: HttpClient = async ({ url, method, body }) => {
		const path = new URL(url).pathname;
		if (method === "POST" && path.endsWith("/repository/commits")) {
			posts.push(JSON.parse(body as string));
			return json({ id: "c-new" });
		}
		if (path.includes("/repository/branches/")) return json({ commit: { id: commitId } });
		if (path.endsWith("/repository/tree")) {
			return json((opts.tree ?? []).map(t => ({ id: t.id, path: t.path, type: "blob" })), { "x-next-page": "" });
		}
		if (path.includes("/repository/blobs/")) {
			const sha = path.split("/").pop() as string;
			return json(opts.blobs?.[sha] ?? {});
		}
		return json([]);
	};
	return { http, posts };
}

function vaultWith(http: HttpClient) {
	return new RemoteGitLabVault("t", "owner", "repo", "main", "dev", "https://gl.test", http);
}

describe("RemoteGitLabVault", () => {
	beforeAll(() => {
		Encryption.init({ settings: { encryptionPassword: "" } } as never);
	});

	it("creates new files and computes the blob SHA locally", async () => {
		const { http, posts } = makeFake({ tree: [] });
		const result = await vaultWith(http).applyChanges(
			[{ path: "a.md", content: FileContent.fromPlainText("hello") }], [],
		);

		expect(posts[0].actions).toEqual([{ action: "create", file_path: "a.md", content: "hello", encoding: "text" }]);
		expect(result.changes).toEqual([{ path: "a.md", type: "ADDED" }]);
		expect(result.newState["a.md"]).toBe(await computeGitBlobSha(new TextEncoder().encode("hello")));
	});

	it("updates files that already exist on the remote", async () => {
		const { http, posts } = makeFake({ tree: [{ path: "a.md", id: "old-sha" }] });
		const result = await vaultWith(http).applyChanges(
			[{ path: "a.md", content: FileContent.fromPlainText("v2") }], [],
		);

		expect(posts[0].actions[0].action).toBe("update");
		expect(result.changes).toEqual([{ path: "a.md", type: "MODIFIED" }]);
		expect(result.newState["a.md"]).toBe(await computeGitBlobSha(new TextEncoder().encode("v2")));
	});

	it("deletes existing files and skips ones not on the remote", async () => {
		const { http, posts } = makeFake({ tree: [{ path: "a.md", id: "s" }] });
		const result = await vaultWith(http).applyChanges([], ["a.md", "ghost.md"]);

		expect(posts[0].actions).toEqual([{ action: "delete", file_path: "a.md" }]);
		expect(result.changes).toEqual([{ path: "a.md", type: "REMOVED" }]);
		expect(result.newState["a.md"]).toBeUndefined();
	});

	it("makes no commit when there is nothing to apply", async () => {
		const { http, posts } = makeFake({ tree: [] });
		const result = await vaultWith(http).applyChanges([], ["ghost.md"]);
		expect(posts).toHaveLength(0);
		expect(result.changes).toEqual([]);
	});

	it("reads and decodes file content from a blob", async () => {
		const contentB64 = FileContent.fromPlainText("payload").toBase64();
		const { http } = makeFake({
			tree: [{ path: "a.md", id: "sha-a" }],
			blobs: { "sha-a": { content: contentB64, encoding: "base64" } },
		});
		const vault = vaultWith(http);
		await vault.readFromSource();
		expect((await vault.readFileContent("a.md")).toPlainText()).toBe("payload");
	});

	it("clear() deletes every file, or returns null when already empty", async () => {
		const { http: fullHttp, posts } = makeFake({ tree: [{ path: "a.md", id: "1" }, { path: "b.md", id: "2" }] });
		const store = await vaultWith(fullHttp).clear();
		expect(posts[0].actions.map(a => a.action)).toEqual(["delete", "delete"]);
		expect(store).toEqual({ localShas: {}, lastFetchedCommitSha: "c-new", lastFetchedRemoteShas: {} });

		const { http: emptyHttp } = makeFake({ tree: [] });
		expect(await vaultWith(emptyHttp).clear()).toBeNull();
	});
});

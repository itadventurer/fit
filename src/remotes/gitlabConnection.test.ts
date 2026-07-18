import { describe, it, expect } from "vitest";
import { GitLabConnection } from "./gitlabConnection";
import { HttpClient, HttpResponse } from "./gitlabHttp";

function json(body: unknown): HttpResponse {
	return { status: 200, headers: {}, text: JSON.stringify(body), json: body };
}

/** Route GET requests by path suffix; unmatched paths return an empty list. */
function router(routes: Record<string, unknown>): HttpClient {
	return async ({ url }) => {
		const path = new URL(url).pathname.replace("/api/v4", "");
		const key = Object.keys(routes).find(k => path === k);
		return json(key ? routes[key] : []);
	};
}

const base = "https://gl.test";

describe("GitLabConnection", () => {
	it("maps username and avatar from /user", async () => {
		const http = router({ "/user": { username: "alice", avatar_url: "http://a/img.png" } });
		const user = await new GitLabConnection("t", base, http).getAuthenticatedUser();
		expect(user).toEqual({ owner: "alice", avatarUrl: "http://a/img.png" });
	});

	it("caches the authenticated user (one request for repeated calls)", async () => {
		let calls = 0;
		const http: HttpClient = async () => { calls++; return json({ username: "a", avatar_url: "" }); };
		const conn = new GitLabConnection("t", base, http);
		await conn.getAuthenticatedUser();
		await conn.getAuthenticatedUser();
		expect(calls).toBe(1);
	});

	it("returns namespace full paths as accessible owners, sorted", async () => {
		const http = router({ "/namespaces": [{ full_path: "group" }, { full_path: "alice" }] });
		expect(await new GitLabConnection("t", base, http).getAccessibleOwners()).toEqual(["alice", "group"]);
	});

	it("filters projects to the requested namespace and returns project paths", async () => {
		const http = router({ "/projects": [
			{ path: "notes", namespace: { full_path: "alice" } },
			{ path: "other", namespace: { full_path: "someone-else" } },
			{ path: "vault", namespace: { full_path: "alice" } },
		] });
		expect(await new GitLabConnection("t", base, http).getReposForOwner("alice")).toEqual(["notes", "vault"]);
	});
});

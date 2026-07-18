import { describe, it, expect } from "vitest";
import { GitLabApi, gitlabApiBase, projectId } from "./gitlabApi";
import { HttpClient, HttpResponse } from "./gitlabHttp";
import { VaultError } from "../vault";

function ok(json: unknown, headers: Record<string, string> = {}): HttpResponse {
	return { status: 200, headers, text: JSON.stringify(json), json };
}

describe("gitlabApiBase / projectId", () => {
	it("normalizes the base URL to /api/v4 and trims trailing slashes", () => {
		expect(gitlabApiBase("https://gitlab.com")).toBe("https://gitlab.com/api/v4");
		expect(gitlabApiBase("https://gitlab.example.com/")).toBe("https://gitlab.example.com/api/v4");
	});

	it("URL-encodes namespace/project into a project id", () => {
		expect(projectId("group/sub", "proj")).toBe("group%2Fsub%2Fproj");
	});
});

describe("GitLabApi.request", () => {
	it("builds URL with query and sends the PAT header", async () => {
		let seen: { url: string; headers?: Record<string, string> } | null = null;
		const http: HttpClient = async (opts) => { seen = opts; return ok({}); };
		await new GitLabApi("tok", "https://gl.test", http).request("GET", "/user", { query: { a: "1", b: "x y" } });
		expect(seen!.url).toBe("https://gl.test/api/v4/user?a=1&b=x%20y");
		expect(seen!.headers?.["PRIVATE-TOKEN"]).toBe("tok");
	});

	it("maps 401/403 to an authentication VaultError", async () => {
		const http: HttpClient = async () => ({ status: 401, headers: {}, text: "{}", json: {} });
		await expect(new GitLabApi("t", "https://gl.test", http).request("GET", "/user"))
			.rejects.toMatchObject({ type: "authentication" } as Partial<VaultError>);
	});

	it("maps 404 to remote_not_found with the provided subject", async () => {
		const http: HttpClient = async () => ({ status: 404, headers: {}, text: "{}", json: {} });
		await expect(
			new GitLabApi("t", "https://gl.test", http).request("GET", "/x", { notFoundSubject: "Project 'a/b'" }),
		).rejects.toMatchObject({ type: "remote_not_found", message: "Project 'a/b' not found or inaccessible" });
	});

	it("maps a thrown transport error to network", async () => {
		const http: HttpClient = async () => { throw new Error("offline"); };
		await expect(new GitLabApi("t", "https://gl.test", http).request("GET", "/x"))
			.rejects.toMatchObject({ type: "network" });
	});
});

describe("GitLabApi.paginated", () => {
	it("follows X-Next-Page until exhausted and concatenates pages", async () => {
		const pages: Record<string, HttpResponse> = {
			"1": ok([{ n: 1 }, { n: 2 }], { "x-next-page": "2" }),
			"2": ok([{ n: 3 }], { "x-next-page": "" }),
		};
		const requestedPages: string[] = [];
		const http: HttpClient = async ({ url }) => {
			const page = new URL(url).searchParams.get("page")!;
			requestedPages.push(page);
			return pages[page];
		};
		const items = await new GitLabApi("t", "https://gl.test", http).paginated<{ n: number }>("/things");
		expect(items.map(i => i.n)).toEqual([1, 2, 3]);
		expect(requestedPages).toEqual(["1", "2"]);
	});
});

/**
 * GitLab REST API helper
 *
 * Shared request/pagination/error-mapping used by GitLabConnection and RemoteGitLabVault.
 * Keeps URL building, auth headers, keyset-free pagination, and VaultError mapping in one
 * place so both classes talk to the API the same way.
 */

import { VaultError } from "../vault";
import { HttpClient, HttpResponse, obsidianHttpClient } from "./gitlabHttp";

/** Normalize a user-entered base URL into the `/api/v4` REST root. */
export function gitlabApiBase(baseUrl: string): string {
	return `${baseUrl.replace(/\/+$/, "")}/api/v4`;
}

/** URL-encoded project id (`namespace/project`) as GitLab expects it in paths. */
export function projectId(owner: string, repo: string): string {
	return encodeURIComponent(`${owner}/${repo}`);
}

export interface RequestOptions {
	query?: Record<string, string>;
	body?: unknown;
	/** Human-readable subject for a 404 message (e.g. "Project 'a/b'"). */
	notFoundSubject?: string;
}

export class GitLabApi {
	readonly apiBase: string;
	private headers: Record<string, string>;
	private http: HttpClient;

	constructor(pat: string, baseUrl: string, http: HttpClient = obsidianHttpClient) {
		this.apiBase = gitlabApiBase(baseUrl);
		// If-None-Match/Cache-Control defeat read-after-write caching, so a read right after
		// a commit reflects it (mirrors RemoteGitHubVault's caching workaround).
		this.headers = {
			"PRIVATE-TOKEN": pat,
			"If-None-Match": "",
			"Cache-Control": "no-cache",
		};
		this.http = http;
	}

	/**
	 * Make a request and return the response on 2xx, or throw a VaultError.
	 * Network failures (no HTTP status) map to VaultError.network.
	 */
	async request(method: string, path: string, options: RequestOptions = {}): Promise<HttpResponse> {
		const url = this.apiBase + path + queryString(options.query);
		const hasBody = options.body !== undefined;
		let res: HttpResponse;
		try {
			res = await this.http({
				url,
				method,
				headers: hasBody ? { ...this.headers, "Content-Type": "application/json" } : this.headers,
				body: hasBody ? JSON.stringify(options.body) : undefined,
			});
		} catch (error) {
			throw VaultError.network(
				(error as { message?: string })?.message || "Couldn't reach GitLab API",
				{ originalError: error },
			);
		}

		if (res.status >= 200 && res.status < 300) return res;
		throw this.mapError(res, options.notFoundSubject);
	}

	/** Fetch all pages of a list endpoint, following GitLab's X-Next-Page header. */
	async paginated<T>(path: string, query: Record<string, string> = {}): Promise<T[]> {
		const out: T[] = [];
		let page = 1;
		for (;;) {
			const res = await this.request("GET", path, { query: { ...query, page: String(page) } });
			if (Array.isArray(res.json)) out.push(...(res.json as T[]));
			const next = header(res, "x-next-page");
			if (!next) break;
			page = Number(next);
			if (!Number.isFinite(page) || page <= 0) break;
		}
		return out;
	}

	private mapError(res: HttpResponse, notFoundSubject?: string): VaultError {
		const message = errorMessage(res);
		if (res.status === 401 || res.status === 403) {
			return VaultError.authentication(message || "Authentication failed. Check your GitLab token.");
		}
		if (res.status === 404) {
			return VaultError.remoteNotFound(
				notFoundSubject ? `${notFoundSubject} not found or inaccessible` : message || "GitLab resource not found",
			);
		}
		return VaultError.network(message || `GitLab API request failed (status ${res.status})`);
	}
}

function queryString(query?: Record<string, string>): string {
	if (!query) return "";
	const parts = Object.entries(query).map(
		([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`,
	);
	return parts.length ? `?${parts.join("&")}` : "";
}

/** Case-insensitive header lookup (requestUrl and fetch differ on header casing). */
function header(res: HttpResponse, name: string): string | undefined {
	const lower = name.toLowerCase();
	for (const [k, v] of Object.entries(res.headers)) {
		if (k.toLowerCase() === lower) return v;
	}
	return undefined;
}

function errorMessage(res: HttpResponse): string {
	const body = res.json as { message?: unknown; error?: unknown } | undefined;
	const raw = body?.message ?? body?.error;
	if (typeof raw === "string") return raw;
	if (raw && typeof raw === "object") return JSON.stringify(raw);
	return res.text?.slice(0, 200) ?? "";
}

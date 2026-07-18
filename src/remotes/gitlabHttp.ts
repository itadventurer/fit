/**
 * GitLab HTTP client
 *
 * Thin HTTP layer for the GitLab REST API. Production uses Obsidian's requestUrl, which
 * bypasses browser CORS and works identically on desktop and mobile — important because
 * self-hosted GitLab instances often do not send permissive CORS headers.
 *
 * The client is injectable (GitLabConnection/RemoteGitLabVault take one) so tests and
 * integration checks can drive the same code against a fetch-based implementation.
 */

import { requestUrl } from "obsidian";

export interface HttpResponse {
	status: number;
	headers: Record<string, string>;
	text: string;
	json: unknown;
}

export interface HttpRequestOptions {
	url: string;
	method?: string;
	headers?: Record<string, string>;
	body?: string;
}

export type HttpClient = (options: HttpRequestOptions) => Promise<HttpResponse>;

/**
 * Default client backed by Obsidian's requestUrl. throw:false lets us map 4xx/5xx
 * to VaultError ourselves instead of requestUrl throwing on non-2xx.
 */
export const obsidianHttpClient: HttpClient = async ({ url, method = "GET", headers, body }) => {
	const res = await requestUrl({ url, method, headers, body, throw: false });
	return {
		status: res.status,
		headers: res.headers ?? {},
		text: res.text,
		json: parseJson(res.text),
	};
};

/** Parse a JSON body, returning undefined for empty or non-JSON responses. */
export function parseJson(text: string | undefined): unknown {
	if (!text) return undefined;
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

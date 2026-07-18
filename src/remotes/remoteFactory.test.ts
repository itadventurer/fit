import { describe, it, expect } from "vitest";
import { connectionKey, createRemoteConnection, createRemoteVault } from "./remoteFactory";
import { GitHubConnection } from "./githubConnection";
import { GitLabConnection } from "./gitlabConnection";
import { RemoteGitHubVault } from "../remoteGitHubVault";
import { RemoteGitLabVault } from "../remoteGitLabVault";
import { FitSettings } from "../fitSettings";

function settings(overrides: Partial<FitSettings>): FitSettings {
	return {
		provider: "github",
		gitlabBaseUrl: "https://gitlab.com",
		pat: "token",
		owner: "o",
		repo: "r",
		branch: "main",
		deviceName: "dev",
		...overrides,
	} as FitSettings;
}

describe("remoteFactory", () => {
	describe("provider resolution", () => {
		it("uses GitHub for provider 'github'", () => {
			expect(createRemoteVault(settings({ provider: "github" }))).toBeInstanceOf(RemoteGitHubVault);
		});

		it("uses GitLab for provider 'gitlab'", () => {
			expect(createRemoteVault(settings({ provider: "gitlab" }))).toBeInstanceOf(RemoteGitLabVault);
		});

		it("treats legacy settings without a provider as GitHub", () => {
			expect(createRemoteVault(settings({ provider: undefined as never }))).toBeInstanceOf(RemoteGitHubVault);
		});
	});

	describe("createRemoteConnection", () => {
		it("returns a GitHub connection when configured", () => {
			expect(createRemoteConnection(settings({ provider: "github" }))).toBeInstanceOf(GitHubConnection);
		});

		it("returns a GitLab connection when configured", () => {
			expect(createRemoteConnection(settings({ provider: "gitlab" }))).toBeInstanceOf(GitLabConnection);
		});

		it("returns null when no PAT is set", () => {
			expect(createRemoteConnection(settings({ pat: "" }))).toBeNull();
			expect(createRemoteConnection(settings({ provider: "gitlab", pat: "" }))).toBeNull();
		});
	});

	describe("connectionKey", () => {
		it("changes when provider, base URL, or PAT changes", () => {
			const base = settings({});
			expect(connectionKey(base)).toBe(connectionKey(settings({})));
			expect(connectionKey(base)).not.toBe(connectionKey(settings({ provider: "gitlab" })));
			expect(connectionKey(base)).not.toBe(connectionKey(settings({ pat: "other" })));
			expect(connectionKey(settings({ provider: "gitlab" })))
				.not.toBe(connectionKey(settings({ provider: "gitlab", gitlabBaseUrl: "https://example.com" })));
		});
	});
});

/**
 * Remote factory
 *
 * Single place that maps the configured provider to its concrete connection and vault
 * implementations, so FitPlugin and Fit stay provider-agnostic. Adding a provider means
 * adding a case here plus its Connection/Vault classes — call sites don't change.
 */

import { FitSettings } from "@/fitSettings";
import { RemoteConnection } from "@/remotes/remoteConnection";
import { GitHubConnection } from "@/remotes/githubConnection";
import { GitLabConnection } from "@/remotes/gitlabConnection";
import { RemoteGitHubVault } from "@/remoteGitHubVault";
import { RemoteGitLabVault } from "@/remoteGitLabVault";
import { RemoteVault, RemoteProvider } from "@/vault";

/**
 * Resolve the effective provider. Settings persisted before multi-provider support have
 * no provider field, so anything other than "gitlab" is treated as GitHub.
 */
function resolveProvider(settings: FitSettings): RemoteProvider {
	return settings.provider === "gitlab" ? "gitlab" : "github";
}

/**
 * Stable key over the settings that affect the remote connection (provider, GitLab base
 * URL, PAT). FitPlugin recreates the connection only when this key changes.
 */
export function connectionKey(settings: FitSettings): string {
	return [resolveProvider(settings), settings.gitlabBaseUrl, settings.pat].join(" ");
}

/**
 * Create the connection used for authentication and repo/branch discovery,
 * or null when the provider has no credentials configured yet.
 */
export function createRemoteConnection(settings: FitSettings): RemoteConnection | null {
	switch (resolveProvider(settings)) {
		case "github":
			return settings.pat ? new GitHubConnection(settings.pat) : null;
		case "gitlab":
			return settings.pat ? new GitLabConnection(settings.pat, settings.gitlabBaseUrl) : null;
	}
}

/**
 * Create the remote vault used for read/write sync operations.
 */
export function createRemoteVault(settings: FitSettings): RemoteVault {
	switch (resolveProvider(settings)) {
		case "github":
			return new RemoteGitHubVault(
				settings.pat,
				settings.owner,
				settings.repo,
				settings.branch,
				settings.deviceName,
			);
		case "gitlab":
			return new RemoteGitLabVault(
				settings.pat,
				settings.owner,
				settings.repo,
				settings.branch,
				settings.deviceName,
				settings.gitlabBaseUrl,
			);
	}
}

/**
 * Remote Connection Interface
 *
 * Provider-agnostic contract for the "connection" side of a remote: authentication
 * and repository/branch discovery that the settings UI needs BEFORE a full
 * owner/repo/branch is configured.
 *
 * This is the abstraction FitPlugin and the settings UI (FitSettingTab) depend on,
 * so GitHub, GitLab, etc. become interchangeable. Concrete implementations:
 * GitHubConnection, GitLabConnection.
 *
 * Terminology: "owner" is the account that holds a repo. It maps to a GitHub
 * user/org login and to a GitLab namespace path; "repo" maps to a GitHub repo name
 * and a GitLab project name.
 */

/**
 * Authenticated user information from the remote provider.
 */
export interface AuthenticatedUser {
	owner: string;      // Provider username/login (GitHub login, GitLab username)
	avatarUrl: string;  // Avatar URL
}

/**
 * Configuration errors - thrown when a connection is used before it is properly configured.
 */
export class ConnectionConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ConnectionConfigError';
	}
}

/**
 * Connection manager contract.
 *
 * Handles authentication and repository/branch discovery. Solves the chicken-and-egg
 * problem where the settings UI needs to authenticate and list repos/branches BEFORE
 * owner/repo/branch are configured.
 *
 * @throws VaultError on authentication failure or network error (see vault.ts)
 */
export interface RemoteConnection {
	/** True if the connection has the credentials it needs to make API calls. */
	readonly isConfigured: boolean;

	/** Authenticated user (login + avatar). Implementations may cache the result. */
	getAuthenticatedUser(): Promise<AuthenticatedUser>;

	/** Owners the authenticated user can access (self + organizations/groups). */
	getAccessibleOwners(): Promise<string[]>;

	/** Repositories under a given owner that the authenticated user can access. */
	getReposForOwner(owner: string): Promise<string[]>;

	/** Branches in a given repository. */
	getBranches(owner: string, repo: string): Promise<string[]>;
}

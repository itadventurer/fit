/**
 * GitLab Connection Manager
 *
 * Implements the provider-agnostic RemoteConnection contract for GitLab: authentication
 * and namespace/project/branch discovery for the settings UI.
 *
 * GitLab terminology mapping: "owner" is a namespace full path (user or group), "repo" is
 * a project path. A project is addressed by the URL-encoded `namespace/project` id.
 */

import { AuthenticatedUser, RemoteConnection } from "./remoteConnection";
import { GitLabApi, projectId } from "./gitlabApi";
import { HttpClient, obsidianHttpClient } from "./gitlabHttp";

interface GitLabUser {
	username: string;
	avatar_url: string;
}

interface GitLabNamespace {
	full_path: string;
}

interface GitLabProject {
	path: string;
	namespace: { full_path: string };
}

interface GitLabBranch {
	name: string;
}

export class GitLabConnection implements RemoteConnection {
	private api: GitLabApi;
	private pat: string;
	private cachedAuthUser: AuthenticatedUser | null = null;

	constructor(pat: string, baseUrl: string, http: HttpClient = obsidianHttpClient) {
		this.pat = pat;
		this.api = new GitLabApi(pat, baseUrl, http);
	}

	get isConfigured(): boolean {
		return !!this.pat;
	}

	async getAuthenticatedUser(): Promise<AuthenticatedUser> {
		if (this.cachedAuthUser) {
			return this.cachedAuthUser;
		}
		const res = await this.api.request("GET", "/user");
		const user = res.json as GitLabUser;
		this.cachedAuthUser = { owner: user.username, avatarUrl: user.avatar_url };
		return this.cachedAuthUser;
	}

	/**
	 * Namespaces the user can access (their own + groups they belong to). These are the
	 * owners under which projects can live.
	 */
	async getAccessibleOwners(): Promise<string[]> {
		const namespaces = await this.api.paginated<GitLabNamespace>("/namespaces", { per_page: "100" });
		return namespaces.map(n => n.full_path).sort();
	}

	/**
	 * Projects the user is a member of, filtered to the requested namespace. Membership
	 * scoping keeps the list to projects the user can actually push to.
	 */
	async getReposForOwner(owner: string): Promise<string[]> {
		const projects = await this.api.paginated<GitLabProject>("/projects", {
			membership: "true",
			simple: "true",
			per_page: "100",
		});
		return projects
			.filter(p => p.namespace.full_path === owner)
			.map(p => p.path)
			.sort();
	}

	async getBranches(owner: string, repo: string): Promise<string[]> {
		const branches = await this.api.paginated<GitLabBranch>(
			`/projects/${projectId(owner, repo)}/repository/branches`,
			{ per_page: "100" },
		);
		return branches.map(b => b.name);
	}
}

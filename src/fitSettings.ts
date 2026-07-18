import { RemoteProvider } from "./vault";

// V1: only "replace" supported. V2 will add "array-merge" | "fields".
export type ObsidianSyncStrategy = "replace";

export interface ObsidianSyncRule {
	sync?: ObsidianSyncStrategy;
	// Known top-level JSON field names captured at enable time.
	// UI warns when the file gains fields not in this list.
	// undefined = not yet captured (no warning shown).
	fields?: string[];
}

// Map of .obsidian/ file path → sync rule. Paths not listed are not synced.
export type ObsidianSyncRules = Record<string, ObsidianSyncRule>;

/** True if the UI can safely read/write this rule (v1 strategies only). */
export function isUiManaged(rule: ObsidianSyncRule): boolean {
	return rule.sync === undefined || rule.sync === "replace";
}

/** Returns fields in currentFields not present in knownFields. */
export function findNewFields(knownFields: string[], currentFields: string[]): string[] {
	const known = new Set(knownFields);
	return currentFields.filter(f => !known.has(f));
}

export interface FitSettings {
	// Remote git host. The pat/owner/repo/branch fields below are shared across providers:
	// for GitHub owner=login and repo=repo name; for GitLab owner=namespace path and
	// repo=project name. gitlabBaseUrl is only read when provider === "gitlab".
	provider: RemoteProvider;
	gitlabBaseUrl: string;   // Base URL of the GitLab instance (e.g. https://gitlab.com or a self-hosted host)
	encryptionPassword: string;
	pat: string;
	owner: string;       // Owner of the repo (may differ from authenticated user for contributor repos)
	avatarUrl: string;
	repo: string;
	branch: string;
	deviceName: string;
	checkEveryXMinutes: number
	autoSync: "on" | "off" | "muted" | "remind"
	notifyChanges: boolean
	notifyConflicts: boolean
	enableDebugLogging: boolean
	syncHiddenFiles: boolean
	obsidianSyncRules: ObsidianSyncRules
}

export const DEFAULT_SETTINGS: FitSettings = {
	provider: "github",
	gitlabBaseUrl: "https://gitlab.com",
	encryptionPassword: "",
	pat: "",
	owner: "",
	avatarUrl: "",
	repo: "",
	branch: "",
	deviceName: "",
	checkEveryXMinutes: 5,
	autoSync: "off",
	notifyChanges: true,
	notifyConflicts: true,
	enableDebugLogging: true,
	syncHiddenFiles: true,
	obsidianSyncRules: {},
};

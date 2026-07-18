import { describe, it, expect } from "vitest";
import FitSettingTab from "@/fitSettingTab";
import { DEFAULT_SETTINGS } from "@/fitSettings";

// Renders only the remote/auth/repo blocks (the full display() also renders an auto-sync
// slider the mock Setting doesn't implement).
async function renderRemoteBlocks(overrides: Record<string, unknown>) {
	const plugin = {
		settings: { ...DEFAULT_SETTINGS, ...overrides },
		remoteConnection: null,
		saveSettings: async () => {},
		fit: { clearRemoteVault: () => {}, remoteVault: null, localVault: {} },
		logger: { log: () => {} },
	};
	const tab = new FitSettingTab({} as never, plugin as never) as unknown as {
		containerEl: HTMLElement;
		remoteProviderBlock: () => void;
		githubUserInfoBlock: () => void;
		repoInfoBlock: () => Promise<void>;
	};
	tab.remoteProviderBlock();
	tab.githubUserInfoBlock();
	await tab.repoInfoBlock();
	const text = (tab.containerEl.textContent || "").replace(/\s+/g, " ");
	const hrefs = Array.from(tab.containerEl.querySelectorAll("a")).map(a => a.getAttribute("href"));
	return { text, hrefs, container: tab.containerEl };
}

describe("FitSettingTab provider selection", () => {
	it("GitHub: no base-URL field, GitHub labels", async () => {
		const { text, container } = await renderRemoteBlocks({ provider: "github" });
		expect(text).toContain("GitHub user info");
		expect(text).toContain("Github personal access token");
		expect(text).not.toContain("GitLab URL");
		// dropdown reflects the selected provider
		const select = container.querySelector("select") as HTMLSelectElement;
		expect(select.value).toBe("github");
	});

	it("GitLab: shows base-URL field and GitLab labels", async () => {
		const { text, container } = await renderRemoteBlocks({
			provider: "gitlab",
			gitlabBaseUrl: "https://gitlab.example.com",
		});
		expect(text).toContain("GitLab URL");
		expect(text).toContain("GitLab user info");
		expect(text).toContain("GitLab personal access token");
		const select = container.querySelector("select") as HTMLSelectElement;
		expect(select.value).toBe("gitlab");
	});

	it("GitLab: the vault web link uses the GitLab tree URL shape", async () => {
		const { text } = await renderRemoteBlocks({
			provider: "gitlab",
			owner: "alice",
			repo: "vault",
			branch: "main",
			gitlabBaseUrl: "https://gitlab.example.com",
		});
		expect(text).toContain("https://gitlab.example.com/alice/vault/-/tree/main");
	});
});

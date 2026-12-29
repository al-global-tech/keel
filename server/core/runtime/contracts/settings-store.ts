import type { ClientState, DiscoveredProject } from "../projects-schema.js";
import type { ClientSettings, SharedSettingsChange } from "../settings-schema.js";

export interface InterruptedRunRecord {
	title: string;
	cwd: string;
	at: number;
	sessionFile?: string;
}

export interface SettingsStorePort {

	readonly dataDir: string;

	getSettings(clientId: string): ClientSettings;

	getSettingsSnapshot(clientId: string): ClientSettings;
	getSettingsVersion(): number;
	saveSettings(clientId: string, settings: Partial<ClientSettings>): ClientSettings;

	subscribeSettings(listener: (change: SharedSettingsChange) => void | Promise<void>): () => void;

	get(clientId: string): ClientState;
	saveLocale(clientId: string, locale: string): void;

	getGoalPrefs(clientId: string): ClientState["goalPrefs"];
	saveGoalPrefs(clientId: string, prefs: ClientState["goalPrefs"]): void;

	remember?(clientId: string, cwd: string, opts?: { promote?: boolean; clearTombstone?: boolean }): void;

	mergeDiscoveredProjects(projects: DiscoveredProject[]): void;
	getRecentProjects(clientId: string): Promise<{ path: string; lastUsed: number; name?: string }[]>;

	getRemovedProjects(clientId: string): string[];
	removeProject(clientId: string, cwd: string): void;
	saveProjectName?(cwd: string, name: string): void;
	getProjectName?(cwd: string): string | undefined;

	getProjectModel(clientId: string, cwd: string, engine?: string): string | undefined;
	saveProjectModel(clientId: string, cwd: string, modelId: string, engine?: string): void;
	getProjectProviderKey(clientId: string, cwd: string, provider: string): string | undefined;
	saveProjectProviderKey(clientId: string, cwd: string, provider: string, keyName: string): void;
	deleteProjectProviderKey(clientId: string, cwd: string, provider: string): void;

	getWorkspaceRoots(clientId: string, cwd: string): string[];
	saveWorkspaceRoots(clientId: string, cwd: string, roots: string[]): void;

	setSessionPinned(cwd: string, sessionPath: string, pinned: boolean): void;
	isSessionPinned(cwd: string, sessionPath: string): boolean;
	getPinnedSessions?(cwd: string): string[];

	clearPinnedSession?(sessionPath: string): void;

	saveInterrupted?(clientId: string, list: InterruptedRunRecord[]): void;

	getDefaultModel(engine?: string): string | undefined;
	saveDefaultModel(modelId: string, engine?: string): void;
	getDefaultProviderKey(provider: string): string | undefined;
	saveDefaultProviderKey(provider: string, keyName: string): void;
}

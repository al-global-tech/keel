import { resolve } from "node:path";
import type { EngineId } from "../../../shared/protocol.js";
import type { ClientSettings, SettingsPreset } from "./settings-schema.js";

export const RECENT_PROJECTS_MAX = 100;

export interface DiscoveredProject {
	path: string;
	lastUsed: number;
	hasRealChat?: boolean;
}

export interface MarkerSettings {

	disabledMarkers: string[];
}

export const DEFAULT_DISABLED_MARKERS: readonly string[] = ["notify", "action", "suggest"];

export interface ConversationOrderState {
	version: number;
	entries: [string, number][];
}

export interface ClientState {
	lastCwd?: string;
	projects: { path: string; lastUsed: number }[];
	goalPrefs?: {
		reviewModel: string | null;
		maxRounds: number;
		locked: boolean;
		execModel?: string | null;
	};
	settings?: ClientSettings;
	presets?: SettingsPreset[];
	interrupted?: { title: string; cwd: string; at: number; sessionFile?: string }[];
	removedProjects?: string[];
	projectNames?: Record<string, string>;
	workspaceRoots?: Record<string, string[]>;
	projectProviderKeys?: Record<string, Record<string, string>>;
	projectModels?: Record<string, string>;
	engineProjectModels?: Record<string, Record<string, string>>;
	defaultModel?: string;
	defaultModels?: Record<string, string>;
	defaultProviderKeys?: Record<string, string>;
	markers?: MarkerSettings;
	pinnedSessions?: Record<string, string[]>;
	conversationOrder?: ConversationOrderState;
	locale?: string;
	engine?: EngineId;
	defaultEngine?: EngineId;
	lastActive?: number;
}

export function normalizePathKey(p: string): string {
	if (p.startsWith("ssh://")) {
		return p;
	}
	try {
		if (process.platform === "win32") {
			return resolve(p).toLowerCase();
		}
		if (/^[a-zA-Z]:[\\/]/.test(p)) {
			const drive = p.slice(0, 2).toLowerCase();

			const rest = p.slice(2).replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/+$/, "");
			return (drive + rest).toLowerCase();
		}
		return resolve(p);
	} catch {
		return process.platform === "win32" ? p.toLowerCase() : p;
	}
}

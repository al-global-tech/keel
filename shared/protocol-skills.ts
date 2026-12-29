export interface UiSkillInfo {
	name: string;
	description: string;
	enabled: boolean;
}

export interface UiExtensionInfo {
	id: string;
	name: string;
	path: string;
	enabled: boolean;
}

export type UiExtensionInventorySource = "cli" | "webui" | "external";

export type UiExtensionInventoryHealth = "online" | "offline" | "error" | "stopped" | "unknown";

export interface UiExtensionInventoryEntry {
	name: string;
	source: UiExtensionInventorySource;
	enabled: boolean;
	version?: string;
	description?: string;
	error?: string;

	switchable?: boolean;

	health?: UiExtensionInventoryHealth;

	toolCount?: number;
}

export type * from "./protocol-settings.js";

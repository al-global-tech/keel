import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "../../settings-schema.js";

const OPTIONAL_ONLY_KEYS = [
	"devNoCache",
	"autoReload",
	"claudePermissionMode",
	"internalMcpEnabled",
	"toolBridgeByEngine",
] as const satisfies readonly (keyof ClientSettings)[];

export const CLIENT_SETTINGS_KEYS: ReadonlySet<string> = new Set<string>([
	...Object.keys(DEFAULT_CLIENT_SETTINGS),
	...OPTIONAL_ONLY_KEYS,
]);

const SET_SETTINGS_META_KEYS: ReadonlySet<string> = new Set<string>([
	"disabledMarkers",
	"quickPhrasesSeeded",
	"toolBridge",
]);

export function pickSetSettingsPayload(raw: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(raw)) {
		if (value === undefined || key === "_promptPluginDevConfigured") continue;
		if (CLIENT_SETTINGS_KEYS.has(key) || SET_SETTINGS_META_KEYS.has(key)) {
			out[key] = value;
		}
	}
	return out;
}

export interface SettingsPatchResult {
	next: Partial<ClientSettings>;

	changed: string[];

	ignored: string[];
}

export function applySettingsPatch(
	current: Partial<ClientSettings> | null | undefined,
	patch: Partial<ClientSettings> | null | undefined,
): SettingsPatchResult {
	const next: Partial<ClientSettings> = { ...current };
	const changed: string[] = [];
	const ignored: string[] = [];
	for (const [rawKey, value] of Object.entries(patch ?? {})) {
		if (!CLIENT_SETTINGS_KEYS.has(rawKey)) {
			ignored.push(rawKey);
			continue;
		}
		if (value === undefined) continue;
		const key = rawKey as keyof ClientSettings;
		if (settingsEqual(readSetting(next, key), value)) continue;
		writeSetting(next, key, value);
		changed.push(rawKey);
	}
	return { next, changed, ignored };
}

function settingsEqual(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
		return a.every((item, index) => settingsEqual(item, b[index]));
	}
	if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
	const left = a as Record<string, unknown>;
	const right = b as Record<string, unknown>;
	const keys = Object.keys(left);
	if (keys.length !== Object.keys(right).length) return false;
	return keys.every((key) => Object.hasOwn(right, key) && settingsEqual(left[key], right[key]));
}

function readSetting(settings: Partial<ClientSettings>, key: keyof ClientSettings): unknown {
	return (settings as Record<keyof ClientSettings, unknown>)[key];
}

export function writeSetting(settings: Partial<ClientSettings>, key: keyof ClientSettings, value: unknown): void {
	(settings as Record<keyof ClientSettings, unknown>)[key] = value;
}

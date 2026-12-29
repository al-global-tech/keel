import { useSyncExternalStore } from "react";

const QUIET_MODE_SETTINGS_KEY = "pi-web-ui:quiet-mode";

export type QuietModeStyle = "fold" | "zero";

export interface QuietModeSettings {
	enabled: boolean;
	style: QuietModeStyle;
}

export const DEFAULT_QUIET_MODE_SETTINGS: QuietModeSettings = { enabled: false, style: "fold" };

export function normalizeQuietModeSettings(raw: unknown): QuietModeSettings {
	if (!raw || typeof raw !== "object") return { ...DEFAULT_QUIET_MODE_SETTINGS };
	const o = raw as Record<string, unknown>;
	return {
		enabled: typeof o.enabled === "boolean" ? o.enabled : DEFAULT_QUIET_MODE_SETTINGS.enabled,
		style: o.style === "zero" ? "zero" : DEFAULT_QUIET_MODE_SETTINGS.style,
	};
}

function loadQuietModeSettings(): QuietModeSettings {
	try {
		const raw = localStorage.getItem(QUIET_MODE_SETTINGS_KEY);
		if (!raw) return { ...DEFAULT_QUIET_MODE_SETTINGS };
		return normalizeQuietModeSettings(JSON.parse(raw));
	} catch {
		return { ...DEFAULT_QUIET_MODE_SETTINGS };
	}
}

let cached: QuietModeSettings | null = null;
const listeners = new Set<() => void>();

export function saveQuietModeSettings(s: QuietModeSettings): void {
	const norm = normalizeQuietModeSettings(s);
	try {
		localStorage.setItem(QUIET_MODE_SETTINGS_KEY, JSON.stringify(norm));
	} catch {}
	cached = norm;
	for (const l of listeners) l();
}

function subscribe(onStoreChange: () => void): () => void {
	listeners.add(onStoreChange);
	return () => {
		listeners.delete(onStoreChange);
	};
}

function getSnapshot(): QuietModeSettings {
	if (!cached) cached = loadQuietModeSettings();
	return cached;
}

export function useQuietMode(): QuietModeSettings {
	return useSyncExternalStore(subscribe, getSnapshot);
}

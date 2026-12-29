import { useSyncExternalStore } from "react";
import { requestJson } from "./api-client";

export interface RecapSegments {
	goal: string;
	now: string;
	next: string;
}

export interface RecapEntry {
	text: string;
	segments: RecapSegments | null;
	model: string;
	at: number;

	revision: number;
}

export interface RecapSettings {
	enabled: boolean;
	model: string;

	expanded: boolean;
}

export interface RecapContext {
	conversationId: string;
	sessionFile?: string;
	clientId: string;
	revision: number;
}

export type RecapErrorKind = "model" | "empty" | "failed";

const SETTINGS_KEY = "keel.recap.settings.v1";
const CACHE_KEY = "keel.recap.cache.v1";
const LEASE_KEY = "keel.recap.lease.v1";
export const RECAP_COOLDOWN_MS = 40_000;
export const RECAP_LEASE_MS = 45_000;
const RECAP_MAX_CACHED = 40;

const DEFAULT_SETTINGS: RecapSettings = { enabled: false, model: "", expanded: false };

function readJson(key: string): unknown {
	try {
		const raw = localStorage.getItem(key);
		return raw ? JSON.parse(raw) : null;
	} catch {
		return null;
	}
}

function writeJson(key: string, value: unknown): void {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {

	}
}

function loadSettings(): RecapSettings {
	const raw = readJson(SETTINGS_KEY);
	if (!raw || typeof raw !== "object") return { ...DEFAULT_SETTINGS };
	const value = raw as Record<string, unknown>;
	return {
		enabled: value.enabled === true,
		model: typeof value.model === "string" ? value.model : "",
		expanded: value.expanded === true,
	};
}

let currentSettings = typeof localStorage === "undefined" ? { ...DEFAULT_SETTINGS } : loadSettings();
const settingsListeners = new Set<() => void>();

function emitSettings(): void {
	for (const listener of settingsListeners) listener();
}

export function readRecapSettings(): RecapSettings {
	return currentSettings;
}

export function saveRecapSettings(patch: Partial<RecapSettings>): void {
	currentSettings = { ...currentSettings, ...patch };
	writeJson(SETTINGS_KEY, currentSettings);
	emitSettings();
}

function subscribeSettings(listener: () => void): () => void {
	settingsListeners.add(listener);
	return () => settingsListeners.delete(listener);
}

if (typeof window !== "undefined") {
	window.addEventListener("storage", (event) => {
		if (event.key !== SETTINGS_KEY) return;
		currentSettings = loadSettings();
		emitSettings();
	});
}

export function useRecapSettings(): RecapSettings {
	return useSyncExternalStore(subscribeSettings, readRecapSettings, readRecapSettings);
}

type CacheMap = Record<string, RecapEntry>;

function readCache(): CacheMap {
	const raw = readJson(CACHE_KEY);
	if (!raw || typeof raw !== "object") return {};
	return raw as CacheMap;
}

function isEntry(value: unknown): value is RecapEntry {
	if (!value || typeof value !== "object") return false;
	const entry = value as Record<string, unknown>;
	return (
		typeof entry.text === "string" &&
		typeof entry.at === "number" &&
		typeof entry.revision === "number" &&
		typeof entry.model === "string"
	);
}

export function readRecapEntry(key: string): RecapEntry | null {
	if (!key) return null;
	const entry = readCache()[key];
	return isEntry(entry) ? entry : null;
}

export function writeRecapEntry(key: string, entry: RecapEntry): void {
	const cache = readCache();
	cache[key] = entry;
	const keys = Object.keys(cache);
	if (keys.length > RECAP_MAX_CACHED) {
		keys
			.filter((item) => item !== key)
			.sort((a, b) => (cache[a]?.at ?? 0) - (cache[b]?.at ?? 0))
			.slice(0, keys.length - RECAP_MAX_CACHED)
			.forEach((item) => delete cache[item]);
	}
	writeJson(CACHE_KEY, cache);
}

export function clearRecapCache(): void {
	writeJson(CACHE_KEY, {});
}

export function recapIsStale(entry: RecapEntry | null, revision: number): boolean {
	return !entry || entry.revision !== revision;
}

const lastAttempt = new Map<string, number>();

export function canAutoAttempt(key: string, now = Date.now()): boolean {
	return now - (lastAttempt.get(key) ?? 0) >= RECAP_COOLDOWN_MS;
}

export function noteAutoAttempt(key: string, now = Date.now()): void {
	lastAttempt.set(key, now);
}

export function claimRecapLease(key: string, now = Date.now()): boolean {
	const raw = readJson(LEASE_KEY);
	const map: Record<string, number> = raw && typeof raw === "object" ? (raw as Record<string, number>) : {};
	for (const item of Object.keys(map)) if (now - (map[item] ?? 0) > RECAP_LEASE_MS * 4) delete map[item];
	if (now - (map[key] ?? 0) < RECAP_LEASE_MS) return false;
	map[key] = now;
	writeJson(LEASE_KEY, map);
	return true;
}

interface RecapResponse {
	text?: unknown;
	segments?: unknown;
	model?: unknown;
	key?: unknown;
	error?: unknown;
}

function readSegments(value: unknown): RecapSegments | null {
	if (!value || typeof value !== "object") return null;
	const raw = value as Record<string, unknown>;
	const goal = typeof raw.goal === "string" ? raw.goal : "";
	const now = typeof raw.now === "string" ? raw.now : "";
	const next = typeof raw.next === "string" ? raw.next : "";
	if (!goal || !now) return null;
	return { goal, now, next };
}

export async function requestRecap(context: RecapContext, model: string, signal: AbortSignal): Promise<RecapEntry> {
	const body = {
		conversationId: context.conversationId || undefined,
		sessionFile: context.sessionFile || undefined,
		clientId: context.clientId || undefined,
		model,
	};
	const data = await requestJson<RecapResponse>("/api/recap", {
		signal,
		body,
		errorFor: (failure) => new RecapRequestError(recapErrorKind(failure.status, failure.serverError)),
	});
	if (typeof data.text !== "string" || !data.text.trim()) throw new RecapRequestError("failed" as RecapErrorKind);
	return {
		text: data.text.trim(),
		segments: readSegments(data.segments),
		model: typeof data.model === "string" ? data.model : model,
		at: Date.now(),
		revision: context.revision,
	};
}

export class RecapRequestError extends Error {
	constructor(readonly kind: RecapErrorKind) {
		super(kind);
	}
}

function recapErrorKind(status: number, message: string): RecapErrorKind {
	if (status === 400) return "model";
	if (status === 404 || /no user\/assistant text|conversation not found/i.test(message)) return "empty";
	return "failed";
}

export function formatRecapAge(at: number, locale: string, now = Date.now()): string {
	const minutes = Math.round((at - now) / 60_000);
	try {
		return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(minutes, "minute");
	} catch {
		return new Date(at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
	}
}

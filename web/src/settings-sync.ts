import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type SettingsSnapshot = Record<string, unknown>;
export type SettingsPatch = Record<string, unknown>;

export interface PendingSetting {

	value: unknown;

	at: number;

	prev: unknown;
}

export type PendingSettings = Record<string, PendingSetting>;

export type SettingsSaveStatus = "idle" | "saving" | "saved" | "failed";

export const MERGE_PATCH_KEYS: ReadonlySet<string> = new Set(["promptOverrides", "toolPromptOverrides", "toolBridge"]);

export const SETTINGS_ACK_TIMEOUT_MS = 10_000;

const SAVED_PULSE_MS = 2_400;

export function isSettingsMap(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function looseEqual(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	try {
		return JSON.stringify(a) === JSON.stringify(b);
	} catch {
		return false;
	}
}

export function mergePatchValue(key: string, prevValue: unknown, nextValue: unknown): unknown {
	if (MERGE_PATCH_KEYS.has(key) && isSettingsMap(prevValue) && isSettingsMap(nextValue)) {
		return { ...prevValue, ...nextValue };
	}
	return nextValue;
}

export function overlayPendingSettings<S extends object>(server: S, pending: PendingSettings): S {
	if (!server || Object.keys(pending).length === 0) return server;
	const merged: SettingsSnapshot = { ...(server as unknown as SettingsSnapshot) };
	for (const [key, entry] of Object.entries(pending)) {
		if (MERGE_PATCH_KEYS.has(key) && isSettingsMap(entry.value)) {
			const base = isSettingsMap(merged[key]) ? merged[key] : {};
			const next: Record<string, unknown> = { ...base };
			for (const [sub, value] of Object.entries(entry.value)) {
				if (typeof value === "string" && !value.trim()) delete next[sub];
				else next[sub] = value;
			}
			merged[key] = next;
		} else {
			merged[key] = entry.value;
		}
	}
	return merged as S;
}

export function isPatchConfirmed(
	key: string,
	serverValue: unknown,
	entry: Pick<PendingSetting, "value" | "prev">,
): boolean {
	const confirmedOne = (sent: unknown, echoed: unknown, before: unknown) => {
		if (looseEqual(echoed, sent)) return true;

		if (typeof sent === "string" && !sent.trim()) return echoed === undefined || echoed === "";
		return !looseEqual(echoed, before);
	};
	if (MERGE_PATCH_KEYS.has(key)) {
		if (!isSettingsMap(entry.value)) return confirmedOne(entry.value, serverValue, entry.prev);
		const sent = entry.value;
		const server = isSettingsMap(serverValue) ? serverValue : {};
		const before = isSettingsMap(entry.prev) ? entry.prev : {};
		for (const [sub, value] of Object.entries(sent)) {
			if (!confirmedOne(value, server[sub], before[sub])) return false;
		}
		return true;
	}
	return confirmedOne(entry.value, serverValue, entry.prev);
}

export function prunePendingSettings(pending: PendingSettings, server: SettingsSnapshot): PendingSettings {
	const entries = Object.entries(pending);
	let changed = false;
	const next: PendingSettings = {};
	for (const [key, entry] of entries) {
		if (isPatchConfirmed(key, server[key], entry)) {
			changed = true;
			continue;
		}
		next[key] = entry;
	}
	return changed ? next : pending;
}

export function reconcileOverrideDraft(
	prev: Record<string, string>,
	serverOverrides: Record<string, string> | undefined,
	keepTokens: Iterable<string>,
): Record<string, string> {
	const next: Record<string, string> = {};
	for (const [token, value] of Object.entries(serverOverrides ?? {})) {
		next[token] = typeof value === "string" ? value : "";
	}
	for (const token of keepTokens) {
		if (Object.hasOwn(prev, token)) next[token] = prev[token] ?? "";
		else delete next[token];
	}
	return next;
}

export function releaseConfirmedDrafts(
	dirty: Iterable<string>,
	draft: Record<string, string>,
	serverOverrides: Record<string, string> | undefined,
): Set<string> {
	const server = serverOverrides ?? {};
	const next = new Set<string>();
	for (const token of dirty) {
		if ((draft[token] ?? "") !== (server[token] ?? "")) next.add(token);
	}
	return next;
}

export interface SettingsSync<S extends object> {

	settings: S;
	status: SettingsSaveStatus;

	failedKeys: string[];
	patch: (patch: SettingsPatch) => void;
	retry: () => void;

	pulse: () => void;
}

export function useSettingsSync<S extends object>(
	serverSettings: S,
	sendPatch: (patch: SettingsPatch) => boolean,
): SettingsSync<S> {
	const [pending, setPending] = useState<PendingSettings>({});
	const pendingRef = useRef<PendingSettings>(pending);
	pendingRef.current = pending;
	const serverRef = useRef<S>(serverSettings);
	serverRef.current = serverSettings;
	const [, setTick] = useState(0);
	const [pulsing, setPulsing] = useState(false);
	const pulseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	const settings = useMemo(() => overlayPendingSettings(serverSettings, pending), [serverSettings, pending]);

	useEffect(() => {
		setPending((prev) =>
			Object.keys(prev).length === 0 ? prev : prunePendingSettings(prev, serverSettings as unknown as SettingsSnapshot),
		);
	}, [serverSettings]);

	const pendingCount = Object.keys(pending).length;

	useEffect(() => {
		if (pendingCount === 0) return;
		const id = setInterval(() => setTick((n) => n + 1), 500);
		return () => clearInterval(id);
	}, [pendingCount]);

	useEffect(() => {
		return () => {
			if (pulseTimer.current) clearTimeout(pulseTimer.current);
		};
	}, []);

	const now = Date.now();
	const failedKeys =
		pendingCount === 0 ? [] : Object.keys(pending).filter((key) => now - pending[key].at >= SETTINGS_ACK_TIMEOUT_MS);

	const patch = useCallback(
		(patchValues: SettingsPatch) => {
			const keys = Object.keys(patchValues).filter((key) => patchValues[key] !== undefined);
			if (keys.length === 0) return;
			const delivered = sendPatch(patchValues);
			const at = delivered ? Date.now() : 0;
			const server = serverRef.current;
			setPending((prev) => {
				const next: PendingSettings = { ...prev };
				for (const key of keys) {
					const existing = prev[key];
					next[key] = {
						value: mergePatchValue(key, existing?.value, patchValues[key]),
						at,

						prev: existing ? existing.prev : (server as SettingsSnapshot)[key],
					};
				}
				return next;
			});
		},
		[sendPatch],
	);

	const retry = useCallback(() => {
		const payload: SettingsPatch = {};
		for (const [key, entry] of Object.entries(pendingRef.current)) payload[key] = entry.value;
		if (Object.keys(payload).length === 0) return;
		const delivered = sendPatch(payload);
		const at = delivered ? Date.now() : 0;
		setPending((prev) => {
			const next: PendingSettings = {};
			for (const [key, entry] of Object.entries(prev)) next[key] = { ...entry, at };
			return next;
		});
	}, [sendPatch]);

	const pulse = useCallback(() => {
		setPulsing(true);
		if (pulseTimer.current) clearTimeout(pulseTimer.current);
		pulseTimer.current = setTimeout(() => setPulsing(false), SAVED_PULSE_MS);
	}, []);

	const status: SettingsSaveStatus =
		failedKeys.length > 0 ? "failed" : pendingCount > 0 ? "saving" : pulsing ? "saved" : "idle";

	return { settings, status, failedKeys, patch, retry, pulse };
}

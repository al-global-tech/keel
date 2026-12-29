import { useCallback, useEffect, useRef, useState } from "react";
import { isDesktopShell, type DesktopShellWindow } from "./desktop.js";

const DESKTOP_REPO = "xing-shuyin/keel";

export interface DesktopRuntimeUpdaterState {
	enabled: boolean;
	phase:
		| "disabled"
		| "idle"
		| "checking"
		| "available"
		| "downloading"
		| "staged"
		| "applying"
		| "done"
		| "up-to-date"
		| "error";
	currentVersion: string | null;
	targetVersion: string | null;
	percent: number;
	transferred: number;
	total: number;
	errorCode: string | null;
	error: string | null;
	checkedAt: number | null;
}

export interface DesktopUpdaterState {
	mode: "auto" | "manual";
	modeReason: "ready" | "dev" | "portable" | "no-feed" | "forced";
	phase: "idle" | "checking" | "available" | "downloading" | "downloaded" | "up-to-date" | "error";
	currentVersion: string;
	targetVersion: string | null;
	releasesBehind: number;
	notes: { version: string; markdown: string }[];
	notesCut: boolean;
	percent: number;
	transferred: number;
	total: number;
	bytesPerSecond: number;
	skippedVersion: string | null;
	errorCode: "network" | "feed" | "permission" | "disk" | "signature" | "unknown" | null;
	error: string | null;
	checkedAt: number | null;
	releasesUrl: string;
	runtime?: DesktopRuntimeUpdaterState;
}

export interface LegacyDesktopUpdaterEvent {
	state: "checking" | "available" | "up-to-date" | "downloading" | "downloaded" | "error";
	version?: string | null;
	percent?: number;
	message?: string;
}

export interface DesktopUpdaterBridge {
	getState?: () => Promise<unknown>;
	check: (options?: { manual?: boolean; channel?: "shell" | "runtime" }) => Promise<unknown>;
	download: (channel?: "shell" | "runtime") => Promise<unknown>;
	cancel?: (channel?: "shell" | "runtime") => Promise<unknown>;
	skip?: (version: string | null) => Promise<unknown>;
	quitAndInstall: () => Promise<unknown>;
	applyRuntime?: () => Promise<unknown>;

	installLocalMsi?: () => Promise<unknown>;
	onEvent: (cb: (msg: unknown) => void) => () => void;
}

export interface MsiQuitInstallResult {
	ok: boolean;
	cancelled?: boolean;
	error?: string;
}

export function parseMsiQuitInstallResult(raw: unknown): MsiQuitInstallResult {
	if (!raw || typeof raw !== "object") return { ok: false, error: "bad-response" };
	const record = raw as Record<string, unknown>;
	if (record.ok === true) return { ok: true };
	return {
		ok: false,
		cancelled: record.cancelled === true ? true : undefined,
		error: typeof record.error === "string" ? record.error : "unknown error",
	};
}

const PHASES = new Set(["idle", "checking", "available", "downloading", "downloaded", "up-to-date", "error"]);
const RUNTIME_PHASES = new Set([
	"disabled",
	"idle",
	"checking",
	"available",
	"downloading",
	"staged",
	"applying",
	"done",
	"up-to-date",
	"error",
]);
const ERROR_CODES = new Set(["network", "feed", "permission", "disk", "signature", "unknown"]);
const MODE_REASONS = new Set(["ready", "dev", "portable", "no-feed", "forced"]);

function str(value: unknown): string | null {
	return typeof value === "string" && value.trim() ? value.trim().replace(/^v/i, "") : null;
}

function num(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function notes(value: unknown): { version: string; markdown: string }[] {
	if (!Array.isArray(value)) return [];
	const out: { version: string; markdown: string }[] = [];
	for (const item of value) {
		if (!item || typeof item !== "object") continue;
		const record = item as { version?: unknown; markdown?: unknown };
		if (typeof record.markdown !== "string" || !record.markdown.trim()) continue;
		out.push({
			version: typeof record.version === "string" ? record.version.replace(/^v/i, "") : "",
			markdown: record.markdown,
		});
	}
	return out;
}

export function parseRuntimeUpdaterState(raw: unknown): DesktopRuntimeUpdaterState | null {
	if (!raw || typeof raw !== "object") return null;
	const record = raw as Record<string, unknown>;
	const phase = typeof record.phase === "string" && RUNTIME_PHASES.has(record.phase) ? record.phase : null;
	if (!phase) return null;
	return {
		enabled: record.enabled === true,
		phase: phase as DesktopRuntimeUpdaterState["phase"],
		currentVersion: str(record.currentVersion),
		targetVersion: str(record.targetVersion),
		percent: Math.max(0, Math.min(100, Math.round(num(record.percent)))),
		transferred: num(record.transferred),
		total: num(record.total),
		errorCode: typeof record.errorCode === "string" ? record.errorCode : null,
		error: typeof record.error === "string" ? record.error : null,
		checkedAt: typeof record.checkedAt === "number" && Number.isFinite(record.checkedAt) ? record.checkedAt : null,
	};
}

export function parseUpdaterState(raw: unknown): DesktopUpdaterState | null {
	if (!raw || typeof raw !== "object") return null;
	const record = raw as Record<string, unknown>;
	const phase = typeof record.phase === "string" && PHASES.has(record.phase) ? record.phase : null;
	const currentVersion = str(record.currentVersion);
	if (!phase || !currentVersion) return null;
	const mode = record.mode === "manual" ? "manual" : "auto";
	const modeReason =
		typeof record.modeReason === "string" && MODE_REASONS.has(record.modeReason)
			? (record.modeReason as DesktopUpdaterState["modeReason"])
			: "ready";
	const errorCode =
		typeof record.errorCode === "string" && ERROR_CODES.has(record.errorCode)
			? (record.errorCode as DesktopUpdaterState["errorCode"])
			: null;
	return {
		mode,
		modeReason,
		phase: phase as DesktopUpdaterState["phase"],
		currentVersion,
		targetVersion: str(record.targetVersion),
		releasesBehind: num(record.releasesBehind),
		notes: notes(record.notes),
		notesCut: record.notesCut === true,
		percent: Math.max(0, Math.min(100, Math.round(num(record.percent)))),
		transferred: num(record.transferred),
		total: num(record.total),
		bytesPerSecond: num(record.bytesPerSecond),
		skippedVersion: str(record.skippedVersion),
		errorCode,
		error: typeof record.error === "string" ? record.error : null,
		checkedAt: typeof record.checkedAt === "number" && Number.isFinite(record.checkedAt) ? record.checkedAt : null,
		releasesUrl: typeof record.releasesUrl === "string" ? record.releasesUrl : desktopReleasesUrl(null),
		runtime: parseRuntimeUpdaterState(record.runtime) ?? undefined,
	};
}

export function legacyUpdaterPatch(event: unknown): Partial<DesktopUpdaterState> | null {
	if (!event || typeof event !== "object") return null;
	const record = event as Partial<LegacyDesktopUpdaterEvent>;
	switch (record.state) {
		case "checking":
			return { phase: "checking", error: null, errorCode: null };
		case "available":
			return {
				phase: "available",
				targetVersion: str(record.version),
				percent: 0,
				error: null,
				errorCode: null,
				releasesUrl: desktopReleasesUrl(str(record.version)),
			};
		case "up-to-date":
			return { phase: "up-to-date", percent: 0, error: null, errorCode: null };
		case "downloading":
			return { phase: "downloading", percent: Math.max(0, Math.min(100, Math.round(num(record.percent)))) };
		case "downloaded":
			return { phase: "downloaded", percent: 100, error: null, errorCode: null };
		case "error":
			return { phase: "error", percent: 0, error: record.message ?? "unknown error", errorCode: "unknown" };
		default:
			return null;
	}
}

export function getDesktopUpdaterBridge(win?: unknown): DesktopUpdaterBridge | null {
	if (!isDesktopShell(win)) return null;
	const w =
		(win as DesktopShellWindow | undefined) ??
		(typeof window === "undefined" ? undefined : (window as unknown as DesktopShellWindow));
	const updater = (w as { piDesktop?: { updater?: DesktopUpdaterBridge } } | undefined)?.piDesktop?.updater;
	if (!updater || typeof updater.check !== "function" || typeof updater.download !== "function") return null;
	return updater;
}

export function desktopReleasesUrl(version: string | null | undefined): string {
	const v = str(version ?? null) ?? "";
	return v
		? `https://github.com/${DESKTOP_REPO}/releases/tag/v${v}`
		: `https://github.com/${DESKTOP_REPO}/releases/latest`;
}

export function hasPendingUpdate(state: DesktopUpdaterState | null): boolean {
	if (!state) return false;
	if (state.phase !== "available" && state.phase !== "downloading" && state.phase !== "downloaded") return false;
	const target = state.targetVersion;
	return !target || target !== state.skippedVersion;
}

export interface DesktopUpdaterController {
	state: DesktopUpdaterState | null;

	bridge: DesktopUpdaterBridge | null;

	actionError: string | null;
	check: (options?: { manual?: boolean; channel?: "shell" | "runtime" }) => void;
	download: (channel?: "shell" | "runtime") => void;
	cancel: (channel?: "shell" | "runtime") => void;
	skip: (version: string | null) => void;
	quitAndInstall: () => void;

	applyRuntime: () => void;

	installLocalMsi: () => Promise<MsiQuitInstallResult>;
	refresh: () => void;
}

export function useDesktopUpdater(): DesktopUpdaterController {
	const [bridge] = useState<DesktopUpdaterBridge | null>(() => getDesktopUpdaterBridge());
	const [state, setState] = useState<DesktopUpdaterState | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const mounted = useRef(true);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);

	const refresh = useCallback(() => {
		if (!bridge?.getState) return;
		bridge
			.getState()
			.then((raw) => {
				const snapshot = parseUpdaterState(raw);

				if (snapshot && mounted.current) setState((prev) => prev ?? snapshot);
			})
			.catch(() => {});
	}, [bridge]);

	useEffect(() => {
		if (!bridge) return;
		refresh();
		return bridge.onEvent((msg) => {
			const snapshot = parseUpdaterState(msg);
			if (snapshot) {
				setActionError(null);
				setState(snapshot);
				return;
			}
			const patch = legacyUpdaterPatch(msg);
			if (!patch) return;
			setState((prev) => (prev ? { ...prev, ...patch } : null));
		});
	}, [bridge, refresh]);

	const run = useCallback(
		(fn: (bridge: DesktopUpdaterBridge) => Promise<unknown>) => {
			if (!bridge) return;
			setActionError(null);
			const pending = fn(bridge);
			if (!pending || typeof pending.catch !== "function") return;
			pending.catch((err: unknown) => {
				if (!mounted.current) return;
				setActionError(err instanceof Error ? err.message : String(err));
			});
		},
		[bridge],
	);

	const check = useCallback(
		(options: { manual?: boolean; channel?: "shell" | "runtime" } = {}) => run((b) => b.check(options)),
		[run],
	);
	const download = useCallback((channel: "shell" | "runtime" = "shell") => run((b) => b.download(channel)), [run]);
	const cancel = useCallback(
		(channel: "shell" | "runtime" = "shell") => run((b) => b.cancel?.(channel) ?? Promise.resolve(false)),
		[run],
	);
	const skip = useCallback((version: string | null) => run((b) => b.skip?.(version) ?? Promise.resolve(false)), [run]);
	const quitAndInstall = useCallback(() => run((b) => b.quitAndInstall()), [run]);
	const applyRuntime = useCallback(() => run((b) => b.applyRuntime?.() ?? Promise.resolve(false)), [run]);

	const installLocalMsi = useCallback(async (): Promise<MsiQuitInstallResult> => {
		if (!bridge?.installLocalMsi) return { ok: false, error: "no-bridge" };
		try {
			return parseMsiQuitInstallResult(await bridge.installLocalMsi());
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : String(err) };
		}
	}, [bridge]);

	return {
		state,
		bridge,
		actionError,
		check,
		download,
		cancel,
		skip,
		quitAndInstall,
		applyRuntime,
		installLocalMsi,
		refresh,
	};
}

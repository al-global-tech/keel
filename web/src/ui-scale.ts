import { useSyncExternalStore } from "react";
import { getDesktopUiScaleBridge } from "./desktop";

export const UI_SCALE_STORAGE_KEY = "pi-web-ui:ui-scale";
export const UI_SCALE_MIN = 0.75;
export const UI_SCALE_MAX = 2;
export const DEFAULT_UI_SCALE = 1;

export const UI_SCALE_STEPS = [0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;

export function normalizeUiScale(raw: unknown): number {
	const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
	if (!Number.isFinite(n)) return DEFAULT_UI_SCALE;
	return Math.round(Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, n)) * 100) / 100;
}

export function loadUiScale(): number {
	try {
		const raw = localStorage.getItem(UI_SCALE_STORAGE_KEY);
		return raw === null ? DEFAULT_UI_SCALE : normalizeUiScale(raw);
	} catch {
		return DEFAULT_UI_SCALE;
	}
}

let cached: number | null = null;
const listeners = new Set<() => void>();

function subscribe(onStoreChange: () => void): () => void {
	listeners.add(onStoreChange);
	return () => {
		listeners.delete(onStoreChange);
	};
}

function getSnapshot(): number {
	if (cached === null) cached = loadUiScale();
	return cached;
}

export function useUiScale(): number {
	return useSyncExternalStore(subscribe, getSnapshot);
}

export function applyUiScale(scale: number): void {
	const norm = normalizeUiScale(scale);
	if (typeof document !== "undefined") {
		const root = document.documentElement;
		root.dataset.uiScale = norm.toFixed(2);
		const bridge = getDesktopUiScaleBridge();
		if (bridge) root.style.removeProperty("--ui-scale");
		else root.style.setProperty("--ui-scale", String(norm));
		if (bridge) void bridge.set(norm).catch(() => {});
	}
	cached = norm;
	for (const l of listeners) l();
}

export function saveUiScale(scale: number): void {
	const norm = normalizeUiScale(scale);
	try {
		localStorage.setItem(UI_SCALE_STORAGE_KEY, String(norm));
	} catch {}
	applyUiScale(norm);
}

export function scaledFontPx(basePx: number, scale: number = getSnapshot()): number {
	return Math.round(basePx * normalizeUiScale(scale) * 10) / 10;
}

function ladderStep(current: number, dir: 1 | -1): number {
	if (dir > 0) return UI_SCALE_STEPS.find((s) => s > current + 1e-6) ?? UI_SCALE_STEPS[UI_SCALE_STEPS.length - 1];
	const lower = [...UI_SCALE_STEPS].reverse().find((s) => s < current - 1e-6);
	return lower ?? UI_SCALE_STEPS[0];
}

export function stepUiScale(dir: 1 | -1): void {
	saveUiScale(ladderStep(getSnapshot(), dir));
}

export function resetUiScale(): void {
	saveUiScale(DEFAULT_UI_SCALE);
}

const zoomKeyOwners = new Set<string>();

export function registerZoomKeyOwner(id: string): () => void {
	zoomKeyOwners.add(id);
	return () => {
		zoomKeyOwners.delete(id);
	};
}

export function hasZoomKeyOwner(): boolean {
	return zoomKeyOwners.size > 0;
}

export function installUiScaleShortcuts(): () => void {
	if (typeof window === "undefined") return () => {};
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.defaultPrevented || event.isComposing || event.altKey) return;
		if (!event.ctrlKey && !event.metaKey) return;
		if (hasZoomKeyOwner()) return;
		const key = event.key;
		const dir = key === "=" || key === "+" ? 1 : key === "-" || key === "_" ? -1 : null;
		if (dir) {
			event.preventDefault();
			stepUiScale(dir);
			return;
		}
		if (key === "0" && !event.shiftKey) {
			event.preventDefault();
			resetUiScale();
		}
	};
	window.addEventListener("keydown", onKeyDown);
	return () => window.removeEventListener("keydown", onKeyDown);
}

export function initUiScale(): () => void {
	applyUiScale(loadUiScale());
	const bridge = getDesktopUiScaleBridge();
	const offStep = bridge?.onStep?.((step) => {
		if (!Number.isFinite(step) || step === 0) resetUiScale();
		else stepUiScale(step > 0 ? 1 : -1);
	});
	const offKeys = installUiScaleShortcuts();
	return () => {
		offKeys();
		offStep?.();
	};
}

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserMode } from "../browser/contracts.js";

export const BROWSER_TAB_ROW_HEIGHT = 40;
export const BROWSER_TOOL_ROW_HEIGHT = 40;
export const BROWSER_TOOLBAR_HEIGHT = BROWSER_TAB_ROW_HEIGHT + BROWSER_TOOL_ROW_HEIGHT;
export const MIN_SPLIT_RATIO = 0.2;
export const MAX_SPLIT_RATIO = 0.8;

export const PANEL_LAYER_MARGIN = 14;
export const PANEL_LAYER_TOP = BROWSER_TOOLBAR_HEIGHT + 8;
export const PANEL_LAYER_MIN_WIDTH = 240;
export const PANEL_LAYER_MIN_HEIGHT = 120;

export const PANEL_LAYER_SHOW_DELAY = 350;

export const ACTION_POPUP_BLUR_GRACE_MS = 300;

export function initialBrowserMode(settings: { defaultMode?: unknown } | undefined): BrowserMode {
	const value = settings?.defaultMode;
	return value === "agent" || value === "browser" || value === "split" ? value : "agent";
}

export function normalizeAgentUrl(value: unknown): string {
	if (typeof value !== "string") throw new Error("Invalid Agent URL");
	const url = new URL(value);
	if (!["http:", "https:"].includes(url.protocol) || /^https?:\/\/[^/]*@/i.test(url.href))
		throw new Error("Agent URL must use HTTP or HTTPS without embedded credentials");
	url.hash = "";
	return url.href;
}

export function isTrustedAgentUrl(value: string, agentUrl: string): boolean {
	try {
		const actual = new URL(value);
		const expected = new URL(agentUrl);
		const base = expected.pathname.replace(/\/+$/, "");
		return (
			["http:", "https:"].includes(actual.protocol) &&
			actual.origin === expected.origin &&
			(actual.pathname === base || actual.pathname.startsWith(`${base}/`))
		);
	} catch {
		return false;
	}
}

export function agentPageWindowTitle(title: string | null | undefined): string | null {
	const next = typeof title === "string" ? title.trim() : "";
	return next === "" ? null : next;
}

export function isBrowserAssetUrl(value: string, assetsDir: string, extraPages: readonly string[] = []): boolean {
	try {
		const url = new URL(value);
		if (url.protocol !== "file:") return false;
		const path = resolve(fileURLToPath(url));
		const pages = ["shell.html", "panel.html", "newtab.html", "office.html", "workspace.html", "search.html"];
		return (
			pages.some((name) => path === resolve(assetsDir, name)) ||
			extraPages.some((page) => !!page && path === resolve(page))
		);
	} catch {
		return false;
	}
}

export function isCustomCredentialAction(action: unknown): boolean {
	if (typeof action !== "string" || action.length === 0) return false;
	return action === "passwords.list" || action.startsWith("passwords.") || action.startsWith("totp.");
}

export function panelLayerDefaultSize(panel: string): { width: number; height: number } {
	return panel === "extensions" ? { width: 360, height: 320 } : { width: 650, height: 620 };
}

export function panelLayerBounds(
	area: { width: number; height: number },
	size: { width: number; height: number },
): { x: number; y: number; width: number; height: number } {
	const areaWidth = Math.max(0, Math.floor(area.width));
	const areaHeight = Math.max(0, Math.floor(area.height));
	const maxWidth = Math.max(PANEL_LAYER_MIN_WIDTH, areaWidth - PANEL_LAYER_MARGIN * 2);
	const maxHeight = Math.max(PANEL_LAYER_MIN_HEIGHT, areaHeight - PANEL_LAYER_TOP - PANEL_LAYER_MARGIN);
	const width = clampPanelSize(size?.width, PANEL_LAYER_MIN_WIDTH, maxWidth);
	const height = clampPanelSize(size?.height, PANEL_LAYER_MIN_HEIGHT, maxHeight);
	return {
		x: Math.max(PANEL_LAYER_MARGIN, areaWidth - PANEL_LAYER_MARGIN - width),
		y: PANEL_LAYER_TOP,
		width,
		height,
	};
}

function clampPanelSize(value: unknown, min: number, max: number): number {
	const size = Math.round(Number(value));
	if (!Number.isFinite(size) || size <= 0) return Math.min(min, max);
	return Math.min(Math.max(size, min), max);
}

export function browserLayout(width: number, height: number, mode: BrowserMode, ratio: number, fullscreen = false) {
	const clampedWidth = Math.max(0, Math.floor(width));
	const clampedHeight = Math.max(0, Math.floor(height));
	const toolbarHeight = fullscreen ? 0 : BROWSER_TOOLBAR_HEIGHT;
	const browserContentHeight = Math.max(0, clampedHeight - toolbarHeight);
	const split = Number.isFinite(ratio) ? Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, ratio)) : 0.5;
	const left = Math.floor(clampedWidth * split);
	const right = clampedWidth - left;

	if (mode === "agent") {
		return {
			browser: { x: 0, y: toolbarHeight, width: clampedWidth, height: browserContentHeight },
			agent: { x: 0, y: 0, width: clampedWidth, height: clampedHeight },
			showBrowser: false,
			showAgent: true,
		};
	}

	if (mode === "split") {
		return {
			browser: { x: left, y: toolbarHeight, width: right, height: browserContentHeight },
			agent: { x: 0, y: 0, width: left, height: clampedHeight },
			showBrowser: true,
			showAgent: true,
		};
	}

	return {
		browser: { x: 0, y: toolbarHeight, width: clampedWidth, height: browserContentHeight },
		agent: { x: 0, y: 0, width: clampedWidth, height: clampedHeight },
		showBrowser: true,
		showAgent: false,
	};
}

export const CANVAS_ACCENT_FALLBACK = "#8b5cf6";

export const CANVAS_ACCENT_CONTRAST_FALLBACK = "#ffffff";

export function resolveCanvasColorVar(name: string, fallback: string, element?: Element | null): string {
	const host = element ?? (typeof document === "undefined" ? null : document.documentElement);
	if (!host || typeof getComputedStyle !== "function") return fallback;
	const value = getComputedStyle(host).getPropertyValue(name).trim();
	return value || fallback;
}

export function canvasExportColorVars(element?: Element | null): Record<string, string> {
	return {
		"--accent": resolveCanvasColorVar("--accent", CANVAS_ACCENT_FALLBACK, element),
		"--accent-contrast": resolveCanvasColorVar("--accent-contrast", CANVAS_ACCENT_CONTRAST_FALLBACK, element),
	};
}

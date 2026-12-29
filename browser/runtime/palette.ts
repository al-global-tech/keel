export const THEME_BACKGROUNDS = {
	dark: "#111215",
	midnight: "#0c1017",
	light: "#f4f6fa",
} as const;

export const DEFAULT_THEME_BACKGROUND: string = THEME_BACKGROUNDS.dark;

export function themeBackground(theme: unknown): string {
	if (typeof theme !== "string" || !Object.hasOwn(THEME_BACKGROUNDS, theme)) return DEFAULT_THEME_BACKGROUND;
	return THEME_BACKGROUNDS[theme as keyof typeof THEME_BACKGROUNDS];
}

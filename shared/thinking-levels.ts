export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export function isThinkingLevel(value: unknown): value is ThinkingLevel {
	return typeof value === "string" && (THINKING_LEVELS as readonly string[]).includes(value);
}

export function clampThinkingLevelToSupported(supported: readonly string[], current: string): string {
	if (supported.includes(current)) return current;
	const curIdx = THINKING_LEVELS.indexOf(current as ThinkingLevel);
	if (curIdx === -1) return supported[0] ?? "off";
	for (let i = curIdx; i < THINKING_LEVELS.length; i++) {
		if (supported.includes(THINKING_LEVELS[i])) return THINKING_LEVELS[i];
	}
	for (let i = curIdx - 1; i >= 0; i--) {
		if (supported.includes(THINKING_LEVELS[i])) return THINKING_LEVELS[i];
	}
	return supported[0] ?? "off";
}

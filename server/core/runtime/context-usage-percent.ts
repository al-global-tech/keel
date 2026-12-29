export type ContextWindowSource = "discovered" | "override" | "unknown";

export function contextUsagePercent(tokens: number | null | undefined, contextWindow: number): number | null {
	if (typeof tokens !== "number" || !Number.isFinite(tokens)) return null;
	if (!Number.isFinite(contextWindow) || contextWindow <= 0) return null;
	return Math.min(100, Math.round((tokens / contextWindow) * 100));
}

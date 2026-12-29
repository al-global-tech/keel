export type AppendRejectionReason = "duplicate" | "cap";

export interface AppendRejectedTool {
	name: string;
	reason: AppendRejectionReason;
}

export interface AppendLoadedToolsResult {
	names: string[];
	rejected: AppendRejectedTool[];
}

export function appendLoadedTools(
	current: readonly string[],
	added: readonly string[],
	cap: number,
): AppendLoadedToolsResult {
	const names: string[] = [];
	const seen = new Set<string>();
	for (const name of current) {
		if (seen.has(name)) continue;
		seen.add(name);
		names.push(name);
	}

	const limit = Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : Number.POSITIVE_INFINITY;
	const rejected: AppendRejectedTool[] = [];
	for (const name of added) {
		if (seen.has(name)) {
			rejected.push({ name, reason: "duplicate" });
			continue;
		}
		if (names.length >= limit) {
			rejected.push({ name, reason: "cap" });
			continue;
		}
		seen.add(name);
		names.push(name);
	}
	return { names, rejected };
}

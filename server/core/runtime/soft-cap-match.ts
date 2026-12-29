function positiveCap(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

export function resolveSoftCapOverride(
	byModel: Record<string, number> | undefined,
	modelId: string | null | undefined,
): number | undefined {
	const key = modelId?.trim();
	if (!key || !byModel) return undefined;
	if (Object.hasOwn(byModel, key)) return positiveCap(byModel[key]);

	const folded = key.toLowerCase();
	let found: number | undefined;
	for (const [candidate, cap] of Object.entries(byModel)) {
		if (candidate.trim().toLowerCase() !== folded) continue;
		const value = positiveCap(cap);
		if (value === undefined) continue;
		if (found !== undefined) return undefined;
		found = value;
	}
	return found;
}

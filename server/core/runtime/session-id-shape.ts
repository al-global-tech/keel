const SESSION_ID_SHAPE = /^[A-Za-z0-9][A-Za-z0-9_-]{5,127}$/;
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidSessionIdShape(id: unknown): id is string {
	return typeof id === "string" && SESSION_ID_SHAPE.test(id) && !/^c-/i.test(id) && !id.includes("..");
}

export function sessionIdFromFileName(name: string): string | undefined {
	const lower = name.toLowerCase();
	if (!lower.endsWith(".jsonl")) return undefined;
	const stem = name.slice(0, -".jsonl".length);
	const idx = stem.lastIndexOf("_");
	if (idx < 0) return undefined;
	const candidate = stem.slice(idx + 1);
	if (!isValidSessionIdShape(candidate)) return undefined;
	return UUID_SHAPE.test(candidate) ? candidate.toLowerCase() : candidate;
}

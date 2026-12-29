import { createHash } from "node:crypto";

export function digestId(...parts: readonly string[]): string {
	return createHash("sha256").update(parts.join("\u0000")).digest("hex");
}

export function targetSessionId(existing: string | undefined, seed: string): string {
	if (existing && existing.trim()) return existing;
	return stableUuid(`${seed}:target`);
}

export function stableUuid(seed: string): string {
	const hex = digestId(seed).slice(0, 32);
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

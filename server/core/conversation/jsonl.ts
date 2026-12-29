import { LIMITS } from "./types.js";
import type { FilePort } from "./ports.js";

export function parseJsonLine(line: string): Record<string, unknown> | undefined {
	const trimmed = line.trim();
	if (!trimmed) return undefined;
	try {
		const parsed: unknown = JSON.parse(trimmed);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
		return parsed as Record<string, unknown>;
	} catch {
		return undefined;
	}
}

export interface ReadJsonLinesOptions {

	maxBytes?: number;
}

export async function readJsonLines(
	files: FilePort,
	path: string,
	onValue: (value: Record<string, unknown>) => boolean | void,
	options: ReadJsonLinesOptions = {},
): Promise<void> {
	const maxBytes = options.maxBytes ?? LIMITS.transcriptBytes;
	let read = 0;
	for await (const line of files.readLines(path)) {
		read += Buffer.byteLength(line) + 1;
		if (read > maxBytes) return;
		const value = parseJsonLine(line);
		if (!value) continue;
		if (onValue(value) === false) return;
	}
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

export function asArray(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string {
	return typeof value === "string" ? value : "";
}

export function toMillis(value: unknown): number {
	if (typeof value === "number" && Number.isFinite(value) && value > 0) {
		return value > 10_000_000_000 ? Math.floor(value) : Math.floor(value * 1000);
	}
	if (typeof value === "string" && value.trim()) {
		const numeric = Number(value);
		if (Number.isFinite(numeric) && numeric > 0) return toMillis(numeric);
		const parsed = Date.parse(value);
		return Number.isFinite(parsed) ? parsed : 0;
	}
	return 0;
}

export function jsonLine(value: unknown): string {
	return `${JSON.stringify(value)}\n`;
}

import { createReadStream, statSync } from "node:fs";
import { createInterface } from "node:readline";

export const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;

export interface JsonlReadOptions {

	maxBytes?: number;

	stopAfter?: number;
}

export function fileSize(file: string): number {
	try {
		return statSync(file).size;
	} catch {
		return 0;
	}
}

export async function readJsonl(
	file: string,
	onValue: (value: Record<string, unknown>, line: string) => boolean | void,
	opts: JsonlReadOptions = {},
): Promise<void> {
	const maxBytes = opts.maxBytes ?? MAX_TRANSCRIPT_BYTES;
	let read = 0;
	const stream = createReadStream(file, { encoding: "utf8" });
	const rl = createInterface({ input: stream, crlfDelay: Infinity });
	try {
		for await (const line of rl) {
			read += Buffer.byteLength(line) + 1;
			if (read > maxBytes) break;
			const trimmed = line.trim();
			if (!trimmed) continue;
			let parsed: unknown;
			try {
				parsed = JSON.parse(trimmed);
			} catch {
				continue;
			}
			if (!parsed || typeof parsed !== "object") continue;
			if (onValue(parsed as Record<string, unknown>, trimmed) === false) break;
		}
	} finally {
		rl.close();
		stream.destroy();
	}
}

export async function peekJsonl(file: string, maxLines = 40): Promise<Record<string, unknown>[]> {
	const out: Record<string, unknown>[] = [];
	await readJsonl(
		file,
		(value) => {
			out.push(value);
			return out.length < maxLines;
		},
		{ maxBytes: 2 * 1024 * 1024 },
	);
	return out;
}

export function pathKind(path: string): "dir" | "file" | "none" {
	try {
		const info = statSync(path);
		if (info.isDirectory()) return "dir";
		return info.isFile() ? "file" : "none";
	} catch {
		return "none";
	}
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

export function asString(value: unknown): string {
	return typeof value === "string" ? value : "";
}

export function asArray(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

export function toMillis(value: unknown): number {
	if (typeof value === "number" && Number.isFinite(value)) {
		return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
	}
	if (typeof value === "string" && value.trim()) {
		const raw = value.trim();
		const normalized = /^\d{4}-\d{2}-\d{2} \d/.test(raw) ? raw.replace(" ", "T") : raw;

		const parsed = Date.parse(normalized.replace(/(\.\d{3})\d+/, "$1"));
		if (Number.isFinite(parsed)) return parsed;
	}
	return 0;
}

export function summarize(text: string, max = 120): string {
	const flat = text.replace(/\s+/g, " ").trim();
	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function stripAnsi(text: string): string {
	// eslint-disable-next-line no-control-regex
	return text.replace(/[\u001b\u009b][[()#;?]*(?:\d{1,4}(?:;\d{0,4})*)?[0-9A-ORZcf-nqry=><]/g, "");
}

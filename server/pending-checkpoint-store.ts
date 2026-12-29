import { readFileSync, rmSync } from "node:fs";
import { writeJsonAtomic } from "./atomic-file.js";
import type { ManualCompactionRequest, PendingCheckpointStorePort } from "./core/runtime/app/manual-compaction.js";
import { validateProvidedSummary } from "./compact-context-tool.js";

const VERSION = 1;

const MAX_AGE_MS = 24 * 60 * 60 * 1000;

type SessionFile = string | null | undefined;

function sidecar(file: SessionFile): string | undefined {
	return file ? `${file}.pending-compaction.json` : undefined;
}

function isRequest(value: unknown): value is ManualCompactionRequest & { requestedAt: number } {
	if (typeof value !== "object" || value === null) return false;
	const r = value as Partial<ManualCompactionRequest & { requestedAt?: unknown; version?: unknown }>;
	return (
		r.version === VERSION &&
		typeof r.instructions === "string" &&
		typeof r.focus === "string" &&
		typeof r.summary === "string" &&
		typeof r.requestedAt === "number" &&
		Number.isFinite(r.requestedAt)
	);
}

export function createPendingCheckpointStore(now: () => number = Date.now): PendingCheckpointStorePort {
	return {
		async save(file, request) {
			const path = sidecar(file);
			if (!path) return;
			await writeJsonAtomic(path, { version: VERSION, requestedAt: now(), ...request });
		},

		take(file) {
			const path = sidecar(file);
			if (!path) return undefined;
			let raw: string;
			try {
				raw = readFileSync(path, "utf8");
			} catch {
				return undefined;
			}

			try {
				rmSync(path, { force: true });
			} catch {

			}
			let parsed: unknown;
			try {
				parsed = JSON.parse(raw);
			} catch {
				return undefined;
			}
			if (!isRequest(parsed)) return undefined;
			const {
				requestedAt,
				version: _version,
				...request
			} = parsed as ManualCompactionRequest & {
				requestedAt: number;
				version?: number;
			};
			if (now() - requestedAt > MAX_AGE_MS) return undefined;

			if (validateProvidedSummary(request.summary ?? "")) return undefined;
			return request;
		},

		clear(file) {
			const path = sidecar(file);
			if (!path) return;
			try {
				rmSync(path, { force: true });
			} catch {

			}
		},
	};
}

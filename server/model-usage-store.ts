import { join } from "node:path";
import { openVersionedDoc } from "./versioned-doc.js";

export const MODEL_USAGE_DOC_VERSION = 1;
export const MAX_MODEL_USAGE_ENTRIES = 500;
const MODEL_ID_MAX = 256;

interface ModelUsageDocument {
	counts: Record<string, number>;
}

export const modelUsageDocPath = (dataDir: string): string => join(dataDir, "model-usage.json");

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function cleanModelId(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (!trimmed || trimmed.length > MODEL_ID_MAX) return null;
	// eslint-disable-next-line no-control-regex
	if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
	return trimmed;
}

export function normalizeModelUsageCounts(raw: unknown): Record<string, number> {
	if (!isRecord(raw)) return {};
	const entries: Array<[string, number]> = [];
	for (const [key, value] of Object.entries(raw)) {
		const id = cleanModelId(key);
		if (!id) continue;
		const n = typeof value === "number" ? Math.floor(value) : 0;
		if (Number.isFinite(n) && n > 0) entries.push([id, n]);
	}
	if (entries.length > MAX_MODEL_USAGE_ENTRIES) {
		entries.sort((a, b) => b[1] - a[1]);
		entries.length = MAX_MODEL_USAGE_ENTRIES;
	}
	return Object.fromEntries(entries);
}

function openStore(dataDir: string) {
	return openVersionedDoc<ModelUsageDocument>({
		file: modelUsageDocPath(dataDir),
		label: "model-usage",
		versions: [MODEL_USAGE_DOC_VERSION],
		parse: (value) => {
			if (!isRecord(value) || !isRecord(value.counts)) return null;
			return { counts: normalizeModelUsageCounts(value.counts) };
		},
		serialize: (value) => ({ version: MODEL_USAGE_DOC_VERSION, counts: value.counts }),
		empty: () => ({ counts: {} }),
	});
}

const writeQueues = new Map<string, Promise<unknown>>();

function serializeWrite<T>(key: string, task: () => Promise<T>): Promise<T> {
	const prev = writeQueues.get(key) ?? Promise.resolve();
	const next = prev.then(task, task);
	const settled = next.then(
		() => undefined,
		() => undefined,
	);
	writeQueues.set(key, settled);
	settled.finally(() => {
		if (writeQueues.get(key) === settled) writeQueues.delete(key);
	});
	return next;
}

export interface ModelUsageStore {
	getUsage(): Record<string, number>;
	increment(modelId: string): Promise<Record<string, number>>;
	merge(counts: Record<string, number>): Promise<Record<string, number>>;
}

export function modelUsageStore(dataDir: string): ModelUsageStore {
	return {
		getUsage: () => openStore(dataDir).read().counts,
		increment(modelId: string) {
			const id = cleanModelId(modelId);
			if (!id) return Promise.resolve(openStore(dataDir).read().counts);
			return serializeWrite(dataDir, async () => {
				const doc = openStore(dataDir);
				const current = doc.assertWritable().counts;
				const next = normalizeModelUsageCounts({
					...current,
					[id]: (current[id] ?? 0) + 1,
				});
				await doc.write({ counts: next });
				return next;
			});
		},
		merge(incoming: Record<string, number>) {
			const cleaned = normalizeModelUsageCounts(incoming);
			if (Object.keys(cleaned).length === 0) return Promise.resolve(openStore(dataDir).read().counts);
			return serializeWrite(dataDir, async () => {
				const doc = openStore(dataDir);
				const current = doc.assertWritable().counts;
				const merged: Record<string, number> = { ...current };
				for (const [id, count] of Object.entries(cleaned)) {

					merged[id] = Math.max(merged[id] ?? 0, count);
				}
				const next = normalizeModelUsageCounts(merged);
				await doc.write({ counts: next });
				return next;
			});
		},
	};
}

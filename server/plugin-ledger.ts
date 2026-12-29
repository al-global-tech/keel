import { join } from "node:path";
import { openVersionedDoc, type VersionedDoc } from "./versioned-doc.js";

export type LedgerDirection = "in" | "out";
export type LedgerState = "claimed" | "done" | "failed";

export interface LedgerRecord {

	id: string;
	key: string;
	direction: LedgerDirection;
	state: LedgerState;
	attempts: number;
	createdAt: number;
	updatedAt: number;

	conversationId?: string;
	runId?: string;

	channel?: string;
	nextAttemptAt?: number;
	errorClass?: string;
	target?: unknown;
	payload?: unknown;

	error?: string;
	meta?: Record<string, unknown>;
}

export interface PluginLedgerOptions {
	dataDir: string;
	pluginId: string;

	maxEntries?: number;

	keepMs?: number;

	maxAttempts?: number;

	flushDelayMs?: number;
	now?: () => number;
}

const KEY_MAX = 200;
export const DEFAULT_MAX_ENTRIES = 2_000;
export const DEFAULT_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_FLUSH_DELAY_MS = 300;

export function normalizeLedgerKey(key: unknown): string | null {
	const k = typeof key === "string" ? key.trim() : "";
	if (!k) return null;
	return k.length > KEY_MAX ? k.slice(0, KEY_MAX) : k;
}

export class PluginLedgerStore {
	readonly pluginId: string;
	readonly maxAttempts: number;
	readonly maxEntries: number;
	readonly keepMs: number;
	readonly now: () => number;
	private readonly records = new Map<string, LedgerRecord>();
	private readonly file: string;
	private readonly doc: VersionedDoc<LedgerRecord[]>;
	private readonly flushDelayMs: number;
	private flushTimer: ReturnType<typeof setTimeout> | null = null;
	private persistChain: Promise<unknown> = Promise.resolve();
	private dirty = false;
	private closed = false;

	constructor(opts: PluginLedgerOptions) {
		this.pluginId = opts.pluginId;
		this.maxEntries = Math.max(16, opts.maxEntries ?? DEFAULT_MAX_ENTRIES);
		this.keepMs = Math.max(0, opts.keepMs ?? DEFAULT_KEEP_MS);
		this.maxAttempts = Math.max(1, opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
		this.flushDelayMs = Math.max(0, opts.flushDelayMs ?? DEFAULT_FLUSH_DELAY_MS);
		this.now = opts.now ?? Date.now;
		this.file = join(opts.dataDir, "plugin-inbox", `${opts.pluginId}.json`);
		this.doc = openVersionedDoc<LedgerRecord[]>({
			file: this.file,
			label: `plugin-ledger(${this.pluginId})`,
			versions: [1],
			versionKey: "v",
			parse: (document) => (Array.isArray(document.records) ? (document.records as LedgerRecord[]) : null),
			serialize: (records) => ({ v: 1, records }),
			empty: () => [],
		});
		this.load();
	}

	private mapKey(direction: LedgerDirection, key: string): string {
		return `${direction}:${key}`;
	}

	private load(): void {
		const loaded = this.doc.read();
		for (const r of loaded) {
			if (!r || typeof r.key !== "string" || typeof r.state !== "string") continue;
			if (!["claimed", "done", "failed"].includes(r.state)) continue;
			const direction: LedgerDirection = r.direction === "out" ? "out" : "in";
			const key = typeof r.key === "string" ? r.key : "";
			if (!key) continue;
			this.records.set(this.mapKey(direction, key), {
				...r,
				direction,
				id: typeof r.id === "string" ? r.id : `${this.pluginId}:${r.key}`,
				attempts: Number.isFinite(r.attempts) ? Number(r.attempts) : 1,
				createdAt: Number.isFinite(r.createdAt) ? Number(r.createdAt) : this.now(),
				updatedAt: Number.isFinite(r.updatedAt) ? Number(r.updatedAt) : this.now(),
			});
		}
	}

	get(key: string, direction: LedgerDirection): LedgerRecord | undefined {
		return this.records.get(this.mapKey(direction, key));
	}

	put(record: LedgerRecord): void {
		this.records.set(this.mapKey(record.direction, record.key), record);
		this.touch();
	}

	delete(key: string, direction: LedgerDirection): void {
		if (!this.records.delete(this.mapKey(direction, key))) return;
		this.touch();
	}

	all(): LedgerRecord[] {
		return [...this.records.values()];
	}

	byDirection(direction: LedgerDirection): LedgerRecord[] {
		const out: LedgerRecord[] = [];
		for (const r of this.records.values()) if (r.direction === direction) out.push(r);
		return out;
	}

	newRecord(fields: {
		key: string;
		direction: LedgerDirection;
		state?: LedgerState;
		attempts?: number;
		record?: Partial<LedgerRecord>;
	}): LedgerRecord {
		const now = this.now();
		return {
			id: `${this.pluginId}:${fields.key}`,
			key: fields.key,
			direction: fields.direction,
			state: fields.state ?? "claimed",
			attempts: fields.attempts ?? 1,
			createdAt: now,
			updatedAt: now,
			...fields.record,
		};
	}

	private touch(): void {
		this.dirty = true;
		if (this.closed) return;
		if (this.flushDelayMs === 0) {
			this.flush();
			return;
		}
		if (this.flushTimer) return;
		this.flushTimer = setTimeout(() => {
			this.flushTimer = null;
			this.flush();
		}, this.flushDelayMs);
		this.flushTimer.unref?.();
	}

	isTerminal(record: LedgerRecord): boolean {
		if (record.state === "done") return true;
		return record.state === "failed" && record.attempts >= this.maxAttempts;
	}

	prune(): void {
		const now = this.now();
		if (this.keepMs > 0) {
			for (const [mapKey, r] of this.records) {
				if (this.isTerminal(r) && now - r.updatedAt > this.keepMs) this.records.delete(mapKey);
			}
		}
		if (this.records.size <= this.maxEntries) return;
		const sorted = [...this.records.values()].sort((a, b) => a.updatedAt - b.updatedAt);
		const drop = this.records.size - this.maxEntries;
		for (let i = 0; i < drop; i++) {
			const r = sorted[i];
			if (r) this.records.delete(this.mapKey(r.direction, r.key));
		}
	}

	flush(): void {
		if (this.flushTimer) {
			clearTimeout(this.flushTimer);
			this.flushTimer = null;
		}
		if (!this.dirty) return;
		this.dirty = false;

		this.prune();
		const snapshot = this.all();
		this.persistChain = this.persistChain.then(async () => {
			try {
				await this.doc.write(snapshot);
			} catch {

				this.dirty = true;
			}
		});
	}

	async drain(): Promise<void> {
		this.flush();
		await this.persistChain;
	}

	async dispose(): Promise<void> {
		this.flush();
		await this.persistChain;
		this.closed = true;
	}
}

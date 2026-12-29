import { normalizeLedgerKey, PluginLedgerStore, type LedgerRecord, type PluginLedgerOptions } from "./plugin-ledger.js";

export type InboxState = "claimed" | "done" | "failed";
export type InboxClaimStatus = "new" | "duplicate";
export type InboxClaimDupReason = "done" | "in-flight" | "dead";

export interface InboxClaimResult {

	id: string;
	status: InboxClaimStatus;
	attempts: number;

	reason?: InboxClaimDupReason;
}

export interface InboxCompleteOptions {
	conversationId?: string;
	runId?: string;
	meta?: Record<string, unknown>;
}

export interface InboxRecordSnapshot {
	id: string;
	key: string;
	state: InboxState;
	attempts: number;
	createdAt: number;
	updatedAt: number;
	conversationId?: string;
	runId?: string;
	error?: string;
	meta?: Record<string, unknown>;
}

export interface PluginInboxOptions extends PluginLedgerOptions {

	stallMs?: number;

	ledger?: PluginLedgerStore;
}

const DEFAULT_STALL_MS = 10 * 60 * 1000;

export class PluginInbox {
	private readonly ledger: PluginLedgerStore;
	private readonly ownsLedger: boolean;
	private readonly stallMs: number;

	constructor(opts: PluginInboxOptions) {
		this.ledger = opts.ledger ?? new PluginLedgerStore(opts);
		this.ownsLedger = !opts.ledger;
		this.stallMs = Math.max(1_000, opts.stallMs ?? DEFAULT_STALL_MS);
	}

	private get now(): number {
		return this.ledger.now();
	}

	claim(key: unknown, meta?: Record<string, unknown>): InboxClaimResult {
		const now = this.now;
		const k = normalizeLedgerKey(key);
		if (!k) {

			return { id: `${this.ledger.pluginId}:`, status: "new", attempts: 1 };
		}
		const existing = this.ledger.get(k, "in");
		if (existing) {
			if (existing.state === "done") {
				return { id: existing.id, status: "duplicate", attempts: existing.attempts, reason: "done" };
			}
			if (existing.state === "failed" && existing.attempts >= this.ledger.maxAttempts) {
				return { id: existing.id, status: "duplicate", attempts: existing.attempts, reason: "dead" };
			}
			const stalled = now - existing.updatedAt >= this.stallMs;
			if (existing.state === "claimed" && !stalled) {
				return { id: existing.id, status: "duplicate", attempts: existing.attempts, reason: "in-flight" };
			}

			if (existing.state === "claimed" && existing.attempts >= this.ledger.maxAttempts) {
				existing.state = "failed";
				existing.error = "repeatedly stalled before completion";
				existing.updatedAt = now;
				this.ledger.put(existing);
				return { id: existing.id, status: "duplicate", attempts: existing.attempts, reason: "dead" };
			}
			existing.state = "claimed";
			existing.attempts += 1;
			existing.updatedAt = now;
			if (meta) existing.meta = { ...existing.meta, ...meta };
			delete existing.error;
			this.ledger.put(existing);
			return { id: existing.id, status: "new", attempts: existing.attempts };
		}
		const record = this.ledger.newRecord({
			key: k,
			direction: "in",
			state: "claimed",
			attempts: 1,
			...(meta ? { record: { meta } } : {}),
		});
		this.ledger.put(record);
		return { id: record.id, status: "new", attempts: 1 };
	}

	complete(key: unknown, opts: InboxCompleteOptions = {}): void {
		const k = normalizeLedgerKey(key);
		if (!k) return;
		const record = this.ledger.get(k, "in");
		if (!record) return;
		record.state = "done";
		record.updatedAt = this.now;
		delete record.error;
		if (opts.conversationId) record.conversationId = opts.conversationId;
		if (opts.runId) record.runId = opts.runId;
		if (opts.meta) record.meta = { ...record.meta, ...opts.meta };
		this.ledger.put(record);
	}

	fail(key: unknown, error: unknown): void {
		const k = normalizeLedgerKey(key);
		if (!k) return;
		const record = this.ledger.get(k, "in");
		if (!record) return;
		record.state = "failed";
		record.updatedAt = this.now;
		record.error = errorText(error);
		this.ledger.put(record);
	}

	pending(): InboxRecordSnapshot[] {
		return this.ledger
			.byDirection("in")
			.filter((r) => !this.ledger.isTerminal(r) && this.now - r.updatedAt >= this.stallMs)
			.map(snapshotOf);
	}

	dead(): InboxRecordSnapshot[] {
		return this.ledger
			.byDirection("in")
			.filter((r) => this.ledger.isTerminal(r) && r.state === "failed")
			.map(snapshotOf);
	}

	snapshot(): InboxRecordSnapshot[] {
		return this.ledger.byDirection("in").map(snapshotOf);
	}

	async flush(): Promise<void> {
		await this.ledger.drain();
	}

	async dispose(): Promise<void> {
		if (this.ownsLedger) await this.ledger.dispose();
		else await this.ledger.drain();
	}
}

function snapshotOf(record: LedgerRecord): InboxRecordSnapshot {
	const out: InboxRecordSnapshot = {
		id: record.id,
		key: record.key,
		state: record.state,
		attempts: record.attempts,
		createdAt: record.createdAt,
		updatedAt: record.updatedAt,
	};
	if (record.conversationId) out.conversationId = record.conversationId;
	if (record.runId) out.runId = record.runId;
	if (record.error) out.error = record.error;
	if (record.meta) out.meta = record.meta;
	return out;
}

function errorText(error: unknown): string {
	const text = error instanceof Error ? error.message : String(error ?? "");
	return text.slice(0, 500);
}

import { randomUUID } from "node:crypto";
import { normalizeLedgerKey, PluginLedgerStore, type LedgerRecord, type PluginLedgerOptions } from "./plugin-ledger.js";

export type DeliveryErrorClass = "network" | "rate_limited" | "expired" | "auth" | "rejected" | "unknown";

const RETRYABLE: ReadonlySet<DeliveryErrorClass> = new Set<DeliveryErrorClass>([
	"network",
	"rate_limited",
	"expired",
	"unknown",
]);

export interface DeliveryItem {
	id: string;
	key: string;
	channel: string;
	target: unknown;
	payload: unknown;
	attempts: number;
	createdAt: number;
	errorClass?: string;
	error?: string;
}

export type DeliveryOutcome =
	{ status: "sent" } | { status: "duplicate" } | { status: "queued"; attempts: number; nextAttemptAt: number };

export interface DeliverySendRequest {
	channel: string;
	target: unknown;
	payload: unknown;

	key?: string;

	classify?: (err: unknown) => DeliveryErrorClass | null;

	backoffMs?: readonly number[];

	ttlMs?: number;
}

export interface DeliverySender {
	channel: string;
	send(item: DeliveryItem): Promise<void>;
}

export interface DeliveryStats {
	queued: number;
	due: number;
	dead: number;
	done: number;
}

export interface DeliveryQueueOptions {
	ledger?: PluginLedgerStore;
	dataDir?: string;
	pluginId?: string;
	backoffMs?: readonly number[];
	ttlMs?: number;
	sendTimeoutMs?: number;
	now?: () => number;
}

const DEFAULT_BACKOFF_MS = [5_000, 30_000, 120_000, 600_000] as const;
const DEFAULT_TTL_MS = 10 * 60 * 1000;
const DEFAULT_SEND_TIMEOUT_MS = 30_000;
const DEFAULT_PUMP_MS = 5_000;

interface RegisteredSender {
	send: (item: DeliveryItem) => Promise<void>;
	classify?: (err: unknown) => DeliveryErrorClass | null;
}

export class DeliveryQueue {
	private readonly ledger: PluginLedgerStore;
	private readonly ownsLedger: boolean;
	private readonly senders = new Map<string, RegisteredSender>();
	private readonly inflight = new Set<string>();
	private pumping = false;
	private readonly backoffMs: readonly number[];
	private readonly ttlMs: number;
	private readonly sendTimeoutMs: number;
	private readonly now: () => number;
	private timer: ReturnType<typeof setInterval> | null = null;

	constructor(opts: DeliveryQueueOptions) {
		if (opts.ledger) {
			this.ledger = opts.ledger;
			this.ownsLedger = false;
		} else {
			if (!opts.dataDir || !opts.pluginId) throw new Error("DeliveryQueue requires ledger or dataDir+pluginId");
			this.ledger = new PluginLedgerStore({
				dataDir: opts.dataDir,
				pluginId: opts.pluginId,
				...(opts.now ? { now: opts.now } : {}),
			} satisfies PluginLedgerOptions);
			this.ownsLedger = true;
		}
		this.backoffMs = opts.backoffMs ?? DEFAULT_BACKOFF_MS;
		this.ttlMs = Math.max(0, opts.ttlMs ?? DEFAULT_TTL_MS);
		this.sendTimeoutMs = Math.max(1_000, opts.sendTimeoutMs ?? DEFAULT_SEND_TIMEOUT_MS);
		this.now = opts.now ?? this.ledger.now;
	}

	registerSender(
		channel: string,
		send: (item: DeliveryItem) => Promise<void>,
		classify?: (err: unknown) => DeliveryErrorClass | null,
	): void {
		const key = String(channel ?? "").trim();
		if (!key) throw new Error("delivery.registerSender: channel 不能为空");
		this.senders.set(key, { send, ...(classify ? { classify } : {}) });
	}

	hasSender(channel: string): boolean {
		return this.senders.has(String(channel ?? "").trim());
	}

	unregisterSender(channel: string): void {
		this.senders.delete(String(channel ?? "").trim());
	}

	async sendNow(req: DeliverySendRequest): Promise<DeliveryOutcome> {
		const channel = String(req.channel ?? "").trim();
		const sender = this.senders.get(channel);
		if (!sender) throw new Error(`delivery: 未注册渠道「${channel}」的发送器`);
		const key = normalizeLedgerKey(req.key ?? `out:${randomUUID()}`);
		if (!key) throw new Error("delivery: 幂等键非法");
		const now = this.now();

		if (this.inflight.has(key)) return { status: "duplicate" };
		const existing = this.ledger.get(key, "out");
		if (existing) {
			if (existing.state === "done") return { status: "duplicate" };
			if (existing.state === "claimed" && !this.ledger.isTerminal(existing)) return { status: "duplicate" };
		}

		const attempts = (existing ? existing.attempts : 0) + 1;
		const item = toItem(channel, key, req, existing, attempts, now);

		this.inflight.add(key);
		try {
			await withTimeout(sender.send(item), this.sendTimeoutMs);
			this.ledger.put(doneRecord(this.ledger, item, now));
			return { status: "sent" };
		} catch (err) {
			const errorClass = classifyError(
				req.classify ? req : sender.classify ? { classify: sender.classify } : undefined,
				err,
			);
			const retryable = errorClass !== null && RETRYABLE.has(errorClass);
			const expired = this.ttlMs > 0 && now - item.createdAt >= this.ttlMs;
			if (!retryable || expired) {
				this.ledger.put(failedRecord(this.ledger, item, attempts, errorClass, err, now));
				throw deliveryError(err, errorClass, expired);
			}
			const nextAttemptAt = now + this.backoffFor(attempts);
			this.ledger.put(queuedRecord(this.ledger, item, attempts, errorClass, err, now, nextAttemptAt));
			return { status: "queued", attempts, nextAttemptAt };
		} finally {
			this.inflight.delete(key);
		}
	}

	async pump(now = this.now()): Promise<{ sent: number; retried: number; dead: number }> {

		if (this.pumping) return { sent: 0, retried: 0, dead: 0 };
		this.pumping = true;
		try {
			return await this.pumpOnce(now);
		} finally {
			this.pumping = false;
		}
	}

	private async pumpOnce(now: number): Promise<{ sent: number; retried: number; dead: number }> {
		let sent = 0;
		let retried = 0;
		let dead = 0;
		const due = this.ledger
			.byDirection("out")
			.filter(
				(r) =>
					r.state === "claimed" &&
					!this.inflight.has(r.key) &&
					(r.nextAttemptAt === undefined || r.nextAttemptAt <= now),
			)
			.sort((a, b) => a.updatedAt - b.updatedAt);
		for (const record of due) {
			const channel = String(record.channel ?? "");
			const sender = this.senders.get(channel);
			if (!sender) continue;
			const item = recordToItem(record);
			const attempts = record.attempts + 1;
			if (this.ttlMs > 0 && now - record.createdAt >= this.ttlMs) {
				this.ledger.put(failedRecord(this.ledger, item, attempts, "expired", new Error("delivery TTL exceeded"), now));
				dead += 1;
				continue;
			}

			if (this.inflight.has(record.key)) continue;
			this.inflight.add(record.key);
			try {
				await withTimeout(sender.send(item), this.sendTimeoutMs);
				this.ledger.put(doneRecord(this.ledger, item, now));
				sent += 1;
			} catch (err) {
				const errorClass = classifyError(sender.classify ? { classify: sender.classify } : undefined, err);
				const retryable = errorClass !== null && RETRYABLE.has(errorClass) && attempts < this.ledger.maxAttempts;
				if (!retryable) {
					this.ledger.put(failedRecord(this.ledger, item, attempts, errorClass, err, now));
					dead += 1;
				} else {
					this.ledger.put(
						queuedRecord(this.ledger, item, attempts, errorClass, err, now, now + this.backoffFor(attempts)),
					);
					retried += 1;
				}
			} finally {
				this.inflight.delete(record.key);
			}
		}
		if (sent + retried + dead > 0) this.ledger.flush();
		return { sent, retried, dead };
	}

	start(intervalMs = DEFAULT_PUMP_MS): void {
		if (this.timer) return;
		const ms = Math.max(500, Math.min(intervalMs, 10 * 60_000));
		this.timer = setInterval(() => void this.pump().catch(() => {}), ms);
		this.timer.unref?.();
	}

	stop(): void {
		if (!this.timer) return;
		clearInterval(this.timer);
		this.timer = null;
	}

	stats(now = this.now()): DeliveryStats {
		let queued = 0;
		let due = 0;
		let dead = 0;
		let done = 0;
		for (const r of this.ledger.byDirection("out")) {
			if (r.state === "done") {
				done += 1;
				continue;
			}
			if (this.ledger.isTerminal(r)) {
				dead += 1;
				continue;
			}
			queued += 1;
			if (r.nextAttemptAt === undefined || r.nextAttemptAt <= now) due += 1;
		}
		return { queued, due, dead, done };
	}

	pending(): DeliveryItem[] {
		return this.ledger
			.byDirection("out")
			.filter((r) => r.state === "claimed" && !this.ledger.isTerminal(r))
			.map(recordToItem);
	}

	dead(): DeliveryItem[] {
		return this.ledger
			.byDirection("out")
			.filter((r) => this.ledger.isTerminal(r))
			.map(recordToItem);
	}

	flush(): void {
		this.ledger.flush();
	}

	dispose(): void {
		this.stop();
		if (this.ownsLedger) this.ledger.dispose();
		else this.ledger.flush();
	}

	private backoffFor(attempts: number): number {
		if (this.backoffMs.length === 0) return 30_000;
		const idx = Math.min(Math.max(0, attempts - 1), this.backoffMs.length - 1);
		return this.backoffMs[idx] ?? 30_000;
	}
}

function toItem(
	channel: string,
	key: string,
	req: DeliverySendRequest,
	existing: LedgerRecord | undefined,
	attempts: number,
	now: number,
): DeliveryItem {
	return {
		id: existing?.id ?? key,
		key,
		channel,
		target: req.target,
		payload: req.payload,
		attempts,
		createdAt: existing?.createdAt ?? now,
	};
}

function recordToItem(record: LedgerRecord): DeliveryItem {
	return {
		id: record.id,
		key: record.key,
		channel: String(record.channel ?? ""),
		target: record.target,
		payload: record.payload,
		attempts: record.attempts,
		createdAt: record.createdAt,
		...(record.errorClass ? { errorClass: record.errorClass } : {}),
		...(record.error ? { error: record.error } : {}),
	};
}

function doneRecord(ledger: PluginLedgerStore, item: DeliveryItem, now: number): LedgerRecord {
	const existing = ledger.get(item.key, "out");
	return {
		id: existing?.id ?? item.id,
		key: item.key,
		direction: "out",
		state: "done",
		attempts: item.attempts,
		createdAt: existing?.createdAt ?? item.createdAt,
		updatedAt: now,
		channel: item.channel,
		target: item.target,
		payload: item.payload,
	};
}

function queuedRecord(
	ledger: PluginLedgerStore,
	item: DeliveryItem,
	attempts: number,
	errorClass: DeliveryErrorClass | null,
	err: unknown,
	now: number,
	nextAttemptAt: number,
): LedgerRecord {
	const existing = ledger.get(item.key, "out");
	return {
		id: existing?.id ?? item.id,
		key: item.key,
		direction: "out",
		state: "claimed",
		attempts,
		createdAt: existing?.createdAt ?? item.createdAt,
		updatedAt: now,
		channel: item.channel,
		target: item.target,
		payload: item.payload,
		nextAttemptAt,
		...(errorClass ? { errorClass } : {}),
		error: errorText(err),
	};
}

function failedRecord(
	ledger: PluginLedgerStore,
	item: DeliveryItem,
	attempts: number,
	errorClass: DeliveryErrorClass | null,
	err: unknown,
	now: number,
): LedgerRecord {
	const existing = ledger.get(item.key, "out");
	return {
		id: existing?.id ?? item.id,
		key: item.key,
		direction: "out",
		state: "failed",

		attempts: Math.max(attempts, ledger.maxAttempts),
		createdAt: existing?.createdAt ?? item.createdAt,
		updatedAt: now,
		channel: item.channel,
		target: item.target,
		payload: item.payload,
		...(errorClass ? { errorClass } : {}),
		error: errorText(err),
	};
}

function classifyError(
	req: { classify?: (err: unknown) => DeliveryErrorClass | null } | undefined,
	err: unknown,
): DeliveryErrorClass | null {
	if (req?.classify) {
		try {
			return req.classify(err);
		} catch {
			return "unknown";
		}
	}
	const tagged = err as { deliveryClass?: unknown } | null;
	const tag = tagged && typeof tagged === "object" ? tagged.deliveryClass : undefined;
	if (tag === "network" || tag === "rate_limited" || tag === "expired" || tag === "auth" || tag === "rejected")
		return tag;
	if (tag === null) return null;
	return "unknown";
}

function errorText(error: unknown): string {
	const text = error instanceof Error ? error.message : String(error ?? "");
	return text.slice(0, 500);
}

function deliveryError(err: unknown, errorClass: DeliveryErrorClass | null, expired: boolean): Error {
	const message = expired ? `delivery TTL exceeded: ${errorText(err)}` : errorText(err);
	const out = new Error(message);
	(out as Error & { deliveryClass?: DeliveryErrorClass | null; cause?: unknown }).deliveryClass = expired
		? "expired"
		: errorClass;
	(out as Error & { cause?: unknown }).cause = err;
	return out;
}

async function withTimeout(promise: Promise<void>, ms: number): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | null = null;
	try {
		await Promise.race([
			promise,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					const err = new Error(`delivery send timed out after ${ms}ms`);
					(err as Error & { deliveryClass?: DeliveryErrorClass }).deliveryClass = "network";
					reject(err);
				}, ms);
				timer.unref?.();
			}),
		]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}

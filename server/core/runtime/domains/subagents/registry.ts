import { getMaxSubagents } from "../../agent-formatters.js";

export type SubagentSettleState = "done" | "failed" | "stopped";

export interface SubagentRecord {
	id: string;
	parentId: string;
	title: string;
	type: string;
	state: "running" | SubagentSettleState;
	startedAt: number;
	settledAt?: number;
	error?: string;
	prompt?: string;

	notifyOnDone?: boolean | "manual";
}

export type SubagentTimerHandle = ReturnType<typeof setTimeout>;
export type SubagentSetTimer = (callback: () => void, ms: number) => SubagentTimerHandle;
export type SubagentClearTimer = (handle: SubagentTimerHandle) => void;

export interface SubagentRegistryOptions {
	now(): number;

	fanoutMax?: number;

	depthMax?: number;
	setTimer?: SubagentSetTimer;
	clearTimer?: SubagentClearTimer;
}

export type SubagentLimitReason = "fanout_limit" | "depth_limit";

export class SubagentRegistryError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "SubagentRegistryError";
	}
}

export class SubagentLimitError extends Error {
	readonly reason: SubagentLimitReason;
	readonly limit: number;
	readonly observed: number;

	constructor(reason: SubagentLimitReason, limit: number, observed: number) {
		super(`subagent ${reason}: limit ${limit}, observed ${observed}`);
		this.name = "SubagentLimitError";
		this.reason = reason;
		this.limit = limit;
		this.observed = observed;
	}
}

export interface SettleWaitOptions {
	timeoutMs: number;
	signal?: AbortSignal;
}

export interface SettleWaitResult {
	reason: "settled" | "timeout" | "aborted";
	id?: string;
}

interface SettleWaiter {
	ids: Set<string>;
	finish(result: SettleWaitResult): void;
}

const defaultSetTimer: SubagentSetTimer = (callback, ms) => setTimeout(callback, ms);
const defaultClearTimer: SubagentClearTimer = (handle) => clearTimeout(handle);

function unrefTimer(handle: SubagentTimerHandle): void {
	const unref = (handle as { unref?: () => void }).unref;
	if (typeof unref === "function") unref.call(handle);
}

function limitOf(value: number | undefined, fallback: number): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
	return Math.max(0, Math.floor(value));
}

function copyOf(record: SubagentRecord): SubagentRecord {
	return { ...record };
}

export class SubagentRegistry {
	private readonly records = new Map<string, SubagentRecord>();
	private readonly waiters = new Set<SettleWaiter>();
	private readonly now: () => number;
	private readonly fixedFanoutMax: number | undefined;
	private readonly depthMax: number;
	private readonly setTimer: SubagentSetTimer;
	private readonly clearTimer: SubagentClearTimer;

	constructor(options: SubagentRegistryOptions) {
		this.now = options.now;
		this.fixedFanoutMax = options.fanoutMax !== undefined ? limitOf(options.fanoutMax, getMaxSubagents()) : undefined;
		this.depthMax = limitOf(options.depthMax, 0);
		this.setTimer = options.setTimer ?? defaultSetTimer;
		this.clearTimer = options.clearTimer ?? defaultClearTimer;
	}

	private effectiveFanoutMax(): number {
		return this.fixedFanoutMax ?? getMaxSubagents();
	}

	register(input: {
		id: string;
		parentId: string;
		title: string;
		type: string;
		prompt?: string;
		notifyOnDone?: boolean | "manual";
	}): SubagentRecord {
		if (this.records.has(input.id)) throw new SubagentRegistryError(`subagent ${input.id} already registered`);
		const record: SubagentRecord = {
			id: input.id,
			parentId: input.parentId,
			title: input.title,
			type: input.type,
			state: "running",
			startedAt: this.now(),
			...(input.prompt ? { prompt: input.prompt } : {}),
			...(input.notifyOnDone === undefined ? {} : { notifyOnDone: input.notifyOnDone }),
		};
		this.records.set(record.id, record);
		return copyOf(record);
	}

	settle(id: string, outcome: { state: SubagentSettleState; error?: string }): boolean {
		const record = this.records.get(id);
		if (!record) return false;
		if (record.settledAt !== undefined) return true;
		record.state = outcome.state;
		record.settledAt = this.now();
		if (outcome.error !== undefined) record.error = outcome.error;

		const waiters = [...this.waiters];
		for (const waiter of waiters) {
			if (waiter.ids.has(id)) waiter.finish({ reason: "settled", id });
		}
		return true;
	}

	reopen(id: string): boolean {
		const record = this.records.get(id);
		if (!record) return false;
		record.state = "running";
		delete record.settledAt;
		delete record.error;
		return true;
	}

	get(id: string): SubagentRecord | undefined {
		const record = this.records.get(id);
		return record ? copyOf(record) : undefined;
	}

	remap(oldId: string, newId: string, parentId?: string): void {
		const record = this.records.get(oldId);
		if (!record) return;
		this.records.delete(oldId);
		record.id = newId;
		if (parentId) record.parentId = parentId;
		this.records.set(newId, record);
		for (const waiter of this.waiters) {
			if (waiter.ids.has(oldId)) {
				waiter.ids.delete(oldId);
				waiter.ids.add(newId);
			}
		}
	}

	updateParentId(oldParentId: string, newParentId: string): void {
		for (const record of this.records.values()) {
			if (record.parentId === oldParentId) {
				record.parentId = newParentId;
			}
		}
	}

	list(scope: { parentId?: string } = {}): SubagentRecord[] {
		const parentId = scope.parentId;
		return [...this.records.values()]
			.filter((record) => parentId === undefined || record.parentId === parentId)
			.sort((a, b) => a.startedAt - b.startedAt)
			.map(copyOf);
	}

	childrenOf(parentId: string): SubagentRecord[] {
		return this.list({ parentId });
	}

	assertCanSpawn(parentId: string): void {
		const running = this.runningCount();
		const fanoutMax = this.effectiveFanoutMax();
		if (fanoutMax > 0 && running >= fanoutMax) {
			throw new SubagentLimitError("fanout_limit", fanoutMax, running);
		}
		if (this.depthMax > 0) {
			const depth = this.depthUnder(parentId);
			if (depth >= this.depthMax) throw new SubagentLimitError("depth_limit", this.depthMax, depth);
		}
	}

	waitForSettle(ids: readonly string[], opts: SettleWaitOptions): Promise<SettleWaitResult> {
		const unique = [...new Set(ids)].filter((id) => typeof id === "string" && id.length > 0);
		const settled = unique.find((id) => this.records.get(id)?.settledAt !== undefined);
		if (settled !== undefined) return Promise.resolve({ reason: "settled", id: settled });
		if (opts.signal?.aborted) return Promise.resolve({ reason: "aborted" });
		const timeoutMs = Number.isFinite(opts.timeoutMs) ? Math.max(0, Math.floor(opts.timeoutMs)) : 0;
		if (timeoutMs === 0) return Promise.resolve({ reason: "timeout" });

		return new Promise<SettleWaitResult>((resolve) => {
			let done = false;
			let timer: SubagentTimerHandle | undefined;
			const finish = (result: SettleWaitResult): void => {
				if (done) return;
				done = true;
				this.waiters.delete(waiter);
				if (timer !== undefined) {
					this.clearTimer(timer);
					timer = undefined;
				}
				opts.signal?.removeEventListener("abort", onAbort);
				resolve(result);
			};
			const onAbort = (): void => finish({ reason: "aborted" });
			const waiter: SettleWaiter = { ids: new Set(unique), finish };
			this.waiters.add(waiter);
			timer = this.setTimer(() => finish({ reason: "timeout" }), timeoutMs);
			unrefTimer(timer);
			opts.signal?.addEventListener("abort", onAbort, { once: true });
		});
	}

	runningCount(): number {
		let count = 0;
		for (const record of this.records.values()) if (record.settledAt === undefined) count++;
		return count;
	}

	private depthUnder(parentId: string): number {
		let depth = 0;
		const seen = new Set<string>();
		for (let record = this.records.get(parentId); record && !seen.has(record.id);) {
			seen.add(record.id);
			depth++;
			record = this.records.get(record.parentId);
		}
		return depth;
	}
}

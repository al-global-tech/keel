import { randomUUID } from "node:crypto";
export type BackgroundExecutorKind = "boot" | "on-demand";
export type BackgroundExecutorRestartPolicy = "never" | "on-failure";
export type BackgroundExecutorState = "pending" | "running" | "failed" | "stopped";

export interface BackgroundExecutorHealth {
	ok: boolean;

	detail?: string;

	stats?: Record<string, unknown>;
}

export interface BackgroundExecutor {

	readonly id: string;
	readonly kind: BackgroundExecutorKind;

	readonly restart?: BackgroundExecutorRestartPolicy;

	start(): Promise<void> | void;
	stop?(): Promise<void> | void;

	health?(): BackgroundExecutorHealth;
}

export interface BackgroundExecutorSnapshot {
	id: string;
	kind: BackgroundExecutorKind;
	state: BackgroundExecutorState;
	startedAt?: number;
	lastError?: string;
	restarts: number;
	health?: BackgroundExecutorHealth;
	healthCheckedAt?: number;
}

export interface BackgroundExecutorRegistryOptions {
	now?: () => number;
	log?: (level: "info" | "warning" | "error", message: string) => void;

	restartCooldownMs?: number;

	maxRestarts?: number;

	restartTimeoutMs?: number;
}

interface Entry {
	executor: BackgroundExecutor;
	state: BackgroundExecutorState;
	runId: string;
	startedAt?: number;
	lastError?: string;
	restarts: number;
	health?: BackgroundExecutorHealth;
	healthCheckedAt?: number;
}

const DEFAULT_PROBE_MS = 60_000;
const DEFAULT_RESTART_COOLDOWN_MS = 5 * 60_000;
const DEFAULT_MAX_RESTARTS = 3;
const DEFAULT_RESTART_TIMEOUT_MS = 30_000;

export class BackgroundExecutorRegistry {
	private readonly entries = new Map<string, Entry>();
	private readonly now: () => number;
	private readonly log: NonNullable<BackgroundExecutorRegistryOptions["log"]>;
	private readonly restartCooldownMs: number;
	private readonly maxRestarts: number;
	private readonly restartTimeoutMs: number;
	private timer: ReturnType<typeof setInterval> | null = null;
	private booted = false;

	constructor(opts: BackgroundExecutorRegistryOptions = {}) {
		this.now = opts.now ?? Date.now;
		this.log = opts.log ?? (() => {});
		this.restartCooldownMs = opts.restartCooldownMs ?? DEFAULT_RESTART_COOLDOWN_MS;
		this.maxRestarts = opts.maxRestarts ?? DEFAULT_MAX_RESTARTS;
		this.restartTimeoutMs = Math.max(1_000, opts.restartTimeoutMs ?? DEFAULT_RESTART_TIMEOUT_MS);
	}

	register(executor: BackgroundExecutor): void {
		if (!executor.id) throw new Error("background executor requires an id");
		if (this.entries.has(executor.id)) {
			throw new Error(`duplicate background executor id: ${executor.id}`);
		}
		this.entries.set(executor.id, {
			executor,
			state: "pending",
			runId: "",
			restarts: 0,
		});
	}

	isBooted(): boolean {
		return this.booted;
	}

	async startAll(): Promise<{ started: string[]; failed: string[] }> {
		if (this.booted) return { started: [], failed: [] };
		this.booted = true;
		const started: string[] = [];
		const failed: string[] = [];
		for (const entry of this.entries.values()) {
			if (entry.executor.kind !== "boot") continue;
			const ok = await this.runStart(entry, "boot");
			if (ok) started.push(entry.executor.id);
			else failed.push(entry.executor.id);
		}
		if (failed.length > 0) {
			this.log("warning", `background executors failed to start: ${failed.join(", ")}`);
		}
		return { started, failed };
	}

	async probe(): Promise<void> {
		const at = this.now();
		for (const entry of this.entries.values()) {
			if (entry.state === "stopped") continue;
			const health = this.readHealth(entry);
			entry.health = health;
			entry.healthCheckedAt = at;
			if (entry.executor.restart !== "on-failure") continue;
			const unhealthy = health ? !health.ok : entry.state === "failed";
			if (!unhealthy) continue;
			if (entry.restarts >= this.maxRestarts) continue;

			const since = entry.startedAt ?? at;
			if (at - since < this.restartCooldownMs) continue;
			entry.restarts += 1;
			this.log("warning", `background executor "${entry.executor.id}" unhealthy, restarting`);

			await Promise.race([
				this.runStart(entry, "restart"),
				new Promise<void>((resolve) => {
					const timer = setTimeout(resolve, this.restartTimeoutMs);
					timer.unref?.();
				}),
			]);
		}
	}

	startProbing(intervalMs = DEFAULT_PROBE_MS): void {
		if (this.timer) return;
		const ms = Math.max(1_000, Math.min(intervalMs, 60 * 60_000));
		this.timer = setInterval(() => void this.probe().catch(() => {}), ms);
		this.timer.unref?.();
	}

	stopProbing(): void {
		if (!this.timer) return;
		clearInterval(this.timer);
		this.timer = null;
	}

	async stopAll(): Promise<void> {
		this.stopProbing();
		for (const entry of this.entries.values()) {
			if (entry.state === "pending") continue;
			entry.state = "stopped";
			const stop = entry.executor.stop;
			if (!stop) continue;
			try {
				await stop.call(entry.executor);
			} catch (err) {
				this.log("warning", `background executor "${entry.executor.id}" stop failed: ${errText(err)}`);
			}
		}
	}

	refreshHealth(): void {
		const at = this.now();
		for (const entry of this.entries.values()) {
			if (!entry.executor.health) continue;
			entry.health = this.readHealth(entry);
			entry.healthCheckedAt = at;
		}
	}

	snapshotLive(): BackgroundExecutorSnapshot[] {
		this.refreshHealth();
		return this.snapshot();
	}

	snapshot(): BackgroundExecutorSnapshot[] {
		const out: BackgroundExecutorSnapshot[] = [];
		for (const entry of this.entries.values()) {
			out.push({
				id: entry.executor.id,
				kind: entry.executor.kind,
				state: entry.state,
				...(entry.startedAt !== undefined ? { startedAt: entry.startedAt } : {}),
				...(entry.lastError ? { lastError: entry.lastError } : {}),
				restarts: entry.restarts,
				...(entry.health ? { health: entry.health } : {}),
				...(entry.healthCheckedAt !== undefined ? { healthCheckedAt: entry.healthCheckedAt } : {}),
			});
		}
		return out;
	}

	unhealthy(): { id: string; state: BackgroundExecutorState; detail: string }[] {
		const out: { id: string; state: BackgroundExecutorState; detail: string }[] = [];
		for (const entry of this.entries.values()) {
			if (entry.executor.kind !== "boot") continue;
			if (entry.state === "pending") {
				out.push({ id: entry.executor.id, state: entry.state, detail: "not started yet" });
				continue;
			}
			if (entry.state === "failed") {
				out.push({ id: entry.executor.id, state: entry.state, detail: entry.lastError ?? "start failed" });
				continue;
			}
			if (entry.health && !entry.health.ok) {
				out.push({ id: entry.executor.id, state: entry.state, detail: entry.health.detail ?? "unhealthy" });
			}
		}
		return out;
	}

	private readHealth(entry: Entry): BackgroundExecutorHealth | undefined {
		const fn = entry.executor.health;
		if (!fn) return undefined;
		try {
			const h = fn.call(entry.executor);
			if (!h || typeof h !== "object") return { ok: true };
			return h;
		} catch (err) {
			return { ok: false, detail: `health() threw: ${errText(err)}` };
		}
	}

	private async runStart(entry: Entry, reason: "boot" | "restart"): Promise<boolean> {
		const id = entry.executor.id;
		entry.runId = randomUUID();
		const runId = entry.runId;
		entry.state = "running";
		entry.startedAt = this.now();
		entry.lastError = undefined;
		entry.health = undefined;
		entry.healthCheckedAt = undefined;
		try {
			await entry.executor.start();

			if (entry.runId !== runId) return false;
			if (reason === "restart") this.log("info", `background executor "${id}" restarted`);
			return true;
		} catch (err) {
			if (entry.runId !== runId) return false;
			entry.state = "failed";
			entry.lastError = errText(err);
			this.log("error", `background executor "${id}" ${reason} failed: ${entry.lastError}`);
			return false;
		}
	}
}

function errText(err: unknown): string {
	if (err instanceof Error) return err.message;
	return String(err);
}

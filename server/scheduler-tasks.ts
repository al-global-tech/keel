import { pick, isZh } from "./i18n.js";
import { armDelay } from "./plugin-schedule.js";
import { createSchedulerRunScope, type SchedulerRunScope } from "./scheduler-run-scope.js";
import { Scope } from "../shared/scope.js";
import {
	computeNextFire,
	DEFAULT_MAX_CONCURRENT_RUNS,
	DEFAULT_MAX_RUN_MS,
	formatBudget,
	nextSlotFrom,
	normalizeSchedulerInput,
	runBudgetMsFor,
	SCHEDULER_HISTORY_MAX,
	SCHEDULER_LOST_RUN_ERROR,
	SCHEDULER_MAX_TASKS,
	SCHEDULER_MISSED_RUN_ERROR,
	SCHEDULER_OVERDUE_GRACE_MS,
	SCHEDULER_STUCK_MS,
	SchedulerValidationError,
	scheduleKey,
	type SchedulerExecutor,
	type SchedulerExecutorResult,
	type SchedulerOccurrence,
	type SchedulerRunRecord,
	type SchedulerTask,
	type SchedulerTaskInput,
	type SchedulerTaskOrigin,
	type SchedulerTaskView,
} from "./scheduler-model.js";
import {
	budgetExceededNotice,
	interruptedRunNotice,
	loadFailedNotice,
	missedOneShotNotice,
	postponedNotice,
	runFailedNotice,
	runSettledNotice,
	triggerFailedNotice,
	type SchedulerNotice,
} from "./scheduler-notices.js";
import {
	editablePatch,
	loadTasks,
	mergeEditedTask,
	sameSessionFile,
	sanitizeHistory,
	saveRunAndClearOccurrence,
	saveTaskDiff,
	type StoredTask,
	validOrigin,
} from "./scheduler-persistence.js";

export type {
	SchedulerCatchUp,
	SchedulerExecutor,
	SchedulerExecutorResult,
	SchedulerKind,
	SchedulerOccurrence,
	SchedulerRunRecord,
	SchedulerTask,
	SchedulerTaskInput,
	SchedulerTaskOrigin,
	SchedulerTaskView,
} from "./scheduler-model.js";
export {
	computeNextFire,
	DEFAULT_MAX_CONCURRENT_RUNS,
	DEFAULT_MAX_RUN_MS,
	describeIntervalMs,
	nextIntervalSlot,
	nextSlotFrom,
	normalizeSchedulerInput,
	runBudgetMsFor,
	SCHEDULER_HISTORY_MAX,
	SCHEDULER_ID_RE,
	SCHEDULER_MAX_INTERVAL_MS,
	SCHEDULER_MAX_TASKS,
	SCHEDULER_MIN_INTERVAL_MS,
	SCHEDULER_OVERDUE_GRACE_MS,
	SCHEDULER_STUCK_MS,
	SchedulerValidationError,
} from "./scheduler-model.js";
export {
	SCHEDULER_DB_FILE,
	SCHEDULER_FILE,
	sameSessionFile,
	schedulerDbFile,
	schedulerFile,
} from "./scheduler-persistence.js";

const CAP_RETRY_MS = 1_000;

const FLUSH_DRAIN_MS = 5_000;

function randomOccurrenceId(): string {
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface SchedulerRunHandle {
	id: string;
	runId?: string;
	startedAt: number;
}

export interface SchedulerRuntimeState {
	runs?: readonly SchedulerRunHandle[];

	loadError?: string;
}

export function schedulerHealth(
	tasks: readonly SchedulerTaskView[],
	now = Date.now(),
	runtime: SchedulerRuntimeState = {},
): { ok: boolean; detail: string; stats: Record<string, unknown> } {
	const enabled = tasks.filter((t) => t.enabled);

	const runs: readonly SchedulerRunHandle[] =
		runtime.runs ??
		tasks
			.filter((t) => t.running)
			.map((t) => ({ id: t.id, startedAt: typeof t.runningSince === "number" ? t.runningSince : now }));
	const runningIds = new Set(runs.map((r) => r.id));
	const knownIds = new Set(tasks.map((t) => t.id));
	const overdue = enabled.filter(
		(t) => !runningIds.has(t.id) && t.nextFire !== null && t.nextFire < now - SCHEDULER_OVERDUE_GRACE_MS,
	);
	const stuck = runs.filter((r) => r.startedAt < now - SCHEDULER_STUCK_MS);
	const orphan = runs.filter((r) => !knownIds.has(r.id));
	const failing = enabled.filter((t) => t.lastRun?.ok === false);
	const ids = overdue.slice(0, 5).map((t) => t.id);
	const stuckIds = stuck.slice(0, 5).map((r) => r.id);
	const detail = [
		runtime.loadError ? `task store unreadable: ${runtime.loadError}` : "",
		overdue.length > 0
			? `${overdue.length} task(s) overdue (not running): ${ids.join(", ")}${overdue.length > ids.length ? "…" : ""}`
			: "",
		stuck.length > 0
			? `${stuck.length} run(s) stuck (started > ${Math.round(SCHEDULER_STUCK_MS / 60_000)}min ago): ${stuckIds.join(", ")}${stuck.length > stuckIds.length ? "…" : ""}`
			: "",
	].filter(Boolean);
	return {
		ok: !runtime.loadError && overdue.length === 0 && stuck.length === 0,
		detail:
			detail.length > 0
				? detail.join("; ")
				: `${tasks.length} task(s), ${enabled.length} enabled, ${runs.length} running`,
		stats: {
			tasks: tasks.length,
			enabled: enabled.length,
			running: runs.length,
			overdue: overdue.length,
			stuck: stuck.length,
			orphanRuns: orphan.length,
			lastRunFailed: failing.length,
		},
	};
}

export class SchedulerStore {
	private tasks = new Map<string, StoredTask>();
	private nextFire = new Map<string, number>();

	private running = new Map<string, { runId: string; startedAt: number; scope: SchedulerRunScope }>();
	private timer: ReturnType<typeof setTimeout> | null = null;
	private started = false;

	private loadError: string | undefined;

	private root: Scope | null = null;

	private capRetryAt = 0;

	private readonly postponed = new Set<string>();

	private readonly inflight = new Set<Promise<unknown>>();

	private chain: Promise<unknown> = Promise.resolve();

	private readonly lang: () => string;
	private readonly maxConcurrentRuns: number;
	private readonly maxRunMs: number;
	private readonly maxTasks: number;

	constructor(
		private readonly dataDir: string,
		private readonly opts: {
			executor?: SchedulerExecutor;
			validateTask?: (task: SchedulerTask) => void;
			onChange?: () => void;
			notify?: (level: "info" | "warning" | "error", text: string, textEn?: string) => void;

			lang?: () => string;
			onTaskRemoved?: (taskId: string) => void;

			maxConcurrentRuns?: number;

			maxRunMs?: number;

			maxTasks?: number;

			beforePersist?: () => void;
		} = {},
	) {
		this.lang = () => opts.lang?.() ?? "zh";
		this.maxConcurrentRuns =
			typeof opts.maxConcurrentRuns === "number" &&
			Number.isFinite(opts.maxConcurrentRuns) &&
			opts.maxConcurrentRuns > 0
				? Math.floor(opts.maxConcurrentRuns)
				: DEFAULT_MAX_CONCURRENT_RUNS;
		this.maxRunMs =
			typeof opts.maxRunMs === "number" && Number.isFinite(opts.maxRunMs) && opts.maxRunMs >= 0
				? Math.floor(opts.maxRunMs)
				: DEFAULT_MAX_RUN_MS;
		this.maxTasks =
			typeof opts.maxTasks === "number" && Number.isFinite(opts.maxTasks) && opts.maxTasks > 0
				? Math.floor(opts.maxTasks)
				: SCHEDULER_MAX_TASKS;
	}

	setExecutor(executor: SchedulerExecutor): void {
		this.opts.executor = executor;
	}

	start(): void {

		if (this.started) return;
		this.load();
		this.started = true;
		this.postponed.clear();
		this.root = new Scope(undefined, "scheduler");
		if (this.loadError) {

			this.announce(loadFailedNotice(this.loadError));
		}
		this.reconcileInterruptedRuns();
		const now = Date.now();
		let hasDueCatchUp = false;
		for (const task of this.tasks.values()) {
			if (!task.enabled) continue;

			const planned = lastPlannedSlot(task);
			const stored = typeof task.nextFireAt === "number" && Number.isFinite(task.nextFireAt) ? task.nextFireAt : null;
			let next: number | null;
			if (stored !== null && stored > (planned ?? 0)) {
				next = stored;
			} else {
				const fromBase = planned ?? Math.max(0, task.updatedAt);
				next = nextSlotFrom(task, fromBase, fromBase);
			}
			if (next === null) continue;
			if (next <= now && task.oneShot && task.catchUp !== "once") {

				this.markOneShotMissed(task.id, next);
				continue;
			}
			if (next <= now && task.catchUp === "once") {
				this.setPhase(task.id, next);
				hasDueCatchUp = true;
			} else if (next <= now) {
				this.setPhase(task.id, nextSlotFrom(task, next, now));
			} else {
				this.setPhase(task.id, next);
			}
		}
		if (hasDueCatchUp) {
			void this.tick(now).catch((err) => this.reportFailure(err));
		}
		this.scheduleNextTimer();
	}

	async flush(deadlineAtMs?: number): Promise<void> {
		const remainingMs = (): number => {
			if (deadlineAtMs === undefined || !Number.isFinite(deadlineAtMs)) return FLUSH_DRAIN_MS;
			return Math.max(0, Math.floor(deadlineAtMs - Date.now()));
		};
		const drainMs = Math.min(FLUSH_DRAIN_MS, remainingMs());
		if (this.inflight.size > 0 && drainMs > 0) {
			let timer: ReturnType<typeof setTimeout> | undefined;

			await Promise.race([
				Promise.allSettled(this.inflight),
				new Promise<void>((resolve) => {
					timer = setTimeout(resolve, drainMs);
					timer.unref?.();
				}),
			]);
			if (timer) clearTimeout(timer);
		}

		for (let i = 0; i < 50; i++) {
			const pending = this.chain;
			await pending.catch(() => {});
			if (this.chain === pending) break;
			if (remainingMs() <= 0) break;
		}
	}

	private track<T>(work: Promise<T>): Promise<T> {
		const settled = work.then(
			() => {},
			() => {},
		);
		this.inflight.add(settled);
		void settled.finally(() => this.inflight.delete(settled));
		return work;
	}

	stop(): void {
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = null;
		}
		this.capRetryAt = 0;
		this.postponed.clear();

		for (const run of this.running.values()) run.scope.dispose("scheduler:stop");
		this.root?.dispose("scheduler:stop");
		this.root = null;

		this.running.clear();
		this.started = false;
	}

	private scheduleNextTimer(): void {
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = null;
		}
		if (!this.started) return;
		const now = Date.now();
		let earliest: number | null = null;
		for (const task of this.tasks.values()) {
			if (!task.enabled || this.running.has(task.id)) continue;
			const next = this.phaseOf(task, now);
			if (next === null) continue;
			if (earliest === null || next < earliest) earliest = next;
		}
		if (earliest === null) return;

		const delay = Math.max(armDelay(earliest, now), this.capRetryAt - now, 1);
		this.timer = setTimeout(() => {
			void this.onTimerFired().catch((err) => this.reportFailure(err));
		}, delay);
		this.timer.unref?.();
	}

	private async onTimerFired(): Promise<void> {
		if (!this.started) return;
		try {
			await this.tick(Date.now());
		} finally {
			this.scheduleNextTimer();
		}
	}

	load(): void {
		const loaded = loadTasks(this.dataDir);
		this.tasks = loaded.tasks;
		this.loadError = loaded.error;
	}

	private setPhase(id: string, phase: number | null): void {
		if (phase === null) this.nextFire.delete(id);
		else this.nextFire.set(id, phase);
		this.persistPhase(id);
	}

	private persistPhase(id: string): void {
		const chained = this.commit((tasks) => {
			const row = tasks.get(id);
			if (!row) return false;
			const phase = this.nextFire.get(id) ?? null;
			if ((row.nextFireAt ?? null) === phase) return false;
			const updated: StoredTask = { ...row };
			if (phase === null) delete updated.nextFireAt;
			else updated.nextFireAt = phase;
			tasks.set(id, updated);
			return true;
		});
		chained.catch((err) => this.reportFailure(err));
	}

	private phaseOf(task: StoredTask, now = Date.now()): number | null {
		const memo = this.nextFire.get(task.id);
		if (typeof memo === "number" && Number.isFinite(memo)) return memo;
		if (typeof task.nextFireAt === "number" && Number.isFinite(task.nextFireAt)) return task.nextFireAt;

		return task.enabled ? computeNextFire(task, Math.max(now, task.updatedAt)) : null;
	}

	runtimeState(): SchedulerRuntimeState {
		return {
			runs: [...this.running].map(([id, run]) => ({ id, runId: run.runId, startedAt: run.startedAt })),
			...(this.loadError ? { loadError: this.loadError } : {}),
		};
	}

	loadFailure(): SchedulerNotice | null {
		return this.loadError ? loadFailedNotice(this.loadError) : null;
	}

	private commit(apply: (tasks: Map<string, StoredTask>) => void | boolean): Promise<void> {
		const run = async () => {
			const prev = this.tasks;
			const next = new Map(prev);
			if (apply(next) === false) return;
			await this.persistDiff(prev, next);
			this.tasks = next;
		};
		const chained = this.chain.then(run, run);
		this.chain = chained.catch(() => {});
		return chained;
	}

	private queueSettledRun(id: string, run: SchedulerRunRecord): void {
		const execute = async () => {
			if (!this.tasks.has(id)) return;
			this.persistRunAndClearOccurrence(id, run);
		};
		const chained = this.chain.then(execute, execute);
		this.chain = chained.catch(() => {});
		chained.catch((err) => this.reportFailure(err));
	}

	private async persistDiff(prev: Map<string, StoredTask>, next: Map<string, StoredTask>): Promise<void> {
		this.opts.beforePersist?.();
		saveTaskDiff(this.dataDir, prev, next);
	}

	private persistRunAndClearOccurrence(id: string, run: SchedulerRunRecord): void {
		this.opts.beforePersist?.();
		saveRunAndClearOccurrence(this.dataDir, id, run);
	}

	private reportFailure(err: unknown): void {
		console.error("[scheduler] execution failed:", err);
	}

	private announce(notice: SchedulerNotice): void {
		this.notify(notice.level, notice.zh, notice.en);
	}

	private notify(...args: Parameters<NonNullable<typeof this.opts.notify>>): void {
		try {
			this.opts.notify?.(...args);
		} catch (err) {
			this.reportFailure(err);
		}
	}

	private changed(): void {
		try {
			this.opts.onChange?.();
		} catch {}
	}

	list(): SchedulerTaskView[] {
		const now = Date.now();
		return [...this.tasks.values()]
			.map((t) => {
				const history = sanitizeHistory(t.history);
				return {
					id: t.id,
					target: t.target ?? "conversation",
					...(t.graphId ? { graphId: t.graphId } : {}),
					name: t.name,
					description: t.description,
					cwd: t.cwd,
					kind: t.kind,
					spec: t.spec,
					...(t.timezone ? { timezone: t.timezone } : {}),
					prompt: t.prompt,
					...(t.materials?.length ? { materials: [...t.materials] } : {}),
					enabled: t.enabled,
					model: t.model,
					thinkingLevel: t.thinkingLevel,
					catchUp: t.catchUp,
					conversationId: t.conversationId,
					sessionFile: t.sessionFile ?? "",
					...(t.botId ? { botId: t.botId } : {}),
					oneShot: t.oneShot,
					ownConversation: t.ownConversation,
					newConversationPerRun: t.newConversationPerRun,
					engine: t.engine,
					...(t.origin ? { origin: { ...t.origin } } : {}),
					...(t.startedAt !== undefined ? { startedAt: t.startedAt } : {}),
					createdAt: t.createdAt,
					updatedAt: t.updatedAt,
					nextFire: this.phaseOf(t, now),
					lastRun: history[0] ?? null,
					history,
					running: this.running.has(t.id),
					...(this.running.get(t.id)?.startedAt !== undefined
						? { runningSince: this.running.get(t.id)!.startedAt }
						: {}),
				} satisfies SchedulerTaskView;
			})
			.sort((a, b) => a.name.localeCompare(b.name, "zh"));
	}

	async upsert(input: SchedulerTaskInput, origin?: SchedulerTaskOrigin): Promise<SchedulerTask> {
		if (origin !== undefined && !validOrigin(origin)) throw new Error("Invalid scheduled-task creation origin");
		let stored!: StoredTask;
		let storedPhase: number | null = null;
		await this.commit((tasks) => {
			const idRaw = String(input.id ?? "").trim();
			const latest = idRaw ? tasks.get(idRaw) : undefined;
			const task = normalizeSchedulerInput(latest ? patchBase(latest, input) : input);
			this.opts.validateTask?.(task);
			const patch = editablePatch(input, task);
			const history = latest?.history ? sanitizeHistory(latest.history) : [];

			const keepsSlot =
				latest !== undefined &&
				Boolean(latest.enabled) &&
				this.nextFire.has(task.id) &&
				scheduleKey(latest) === scheduleKey(task);
			const phase = !task.enabled
				? null
				: keepsSlot
					? (this.nextFire.get(task.id) ?? null)
					: computeNextFire(task, Date.now());
			storedPhase = phase;
			if (!latest) {

				if (tasks.size >= this.maxTasks) {
					throw new SchedulerValidationError(
						"too_many_tasks",
						`定时任务数量已达上限（${this.maxTasks} 个）：先删掉不再需要的任务再新建。`,
						`Too many scheduled tasks (limit ${this.maxTasks}): delete unused tasks before creating more.`,
					);
				}

				const created: StoredTask = withPhase(
					{
						...task,
						history,
						...(origin ? { origin: { ...origin } } : {}),
						...(task.target !== "canvas" && !task.conversationId && !task.sessionFile ? { ownConversation: true } : {}),
					},
					phase,
				);
				tasks.set(task.id, created);
				stored = { ...created };
				return;
			}
			const next = mergeEditedTask(latest, patch, history);

			const prevTarget = latest.target ?? "conversation";
			const nextTarget = next.target ?? "conversation";
			if (prevTarget !== nextTarget) {
				if (nextTarget === "canvas") {
					next.conversationId = "";
					next.sessionFile = "";
					next.ownConversation = false;
				} else if (!next.conversationId && !next.sessionFile) {
					next.ownConversation = true;
				}
			}

			if (input.botId !== undefined && (latest.botId ?? "") !== (task.botId ?? "")) {
				next.conversationId = "";
				next.sessionFile = "";

				next.ownConversation = task.target !== "canvas";
			}
			const saved = withPhase(next, phase);
			tasks.set(task.id, saved);
			stored = { ...saved };
		});

		this.setPhase(stored.id, storedPhase);
		this.scheduleNextTimer();
		this.changed();
		return stored;
	}

	async cancelUnstartedFromCalls(
		sessionFile: string,
		toolCallIds: ReadonlySet<string>,
		commit?: () => void,
	): Promise<number> {
		const removed: string[] = [];
		for (const [id, task] of this.tasks) {
			if (
				!task.origin ||
				!sameSessionFile(task.origin.sessionFile, sessionFile) ||
				!toolCallIds.has(task.origin.toolCallId) ||
				this.running.has(id) ||
				task.startedAt !== undefined ||
				task.history?.length
			)
				continue;
			removed.push(id);
		}
		const previous = this.tasks;
		if (removed.length)
			await this.commit((tasks) => {
				for (const id of removed) tasks.delete(id);
			});
		try {
			commit?.();
		} catch (err) {
			if (removed.length) {
				try {
					await this.commit((tasks) => {
						for (const id of removed) {
							const before = previous.get(id);
							if (before) tasks.set(id, before);
						}
					});
				} catch (restoreError) {
					throw new Error(
						`Transcript update failed (${String(err)}); scheduled tasks could not be restored (${String(restoreError)}). Inspect the scheduler before retrying.`,
					);
				}
			}
			throw err;
		}
		if (!removed.length) return 0;
		for (const id of removed) {
			this.nextFire.delete(id);
			try {
				this.opts.onTaskRemoved?.(id);
			} catch (err) {
				this.reportFailure(err);
			}
		}
		this.scheduleNextTimer();
		this.changed();
		return removed.length;
	}

	async remove(id: string): Promise<boolean> {
		const ok = this.tasks.has(id);
		if (!ok) return false;
		await this.commit((tasks) => {
			tasks.delete(id);
		});
		this.nextFire.delete(id);
		this.postponed.delete(id);
		this.scheduleNextTimer();
		this.changed();
		try {
			this.opts.onTaskRemoved?.(id);
		} catch {}

		this.running.get(id)?.scope.dispose("scheduler:task-removed");
		return true;
	}

	async setEnabled(id: string, enabled: boolean): Promise<SchedulerTask | null> {
		const prev = this.tasks.get(id);
		if (!prev) return null;
		const t = { ...prev, enabled, updatedAt: Date.now() };
		const phase = enabled ? computeNextFire(t, Date.now()) : null;
		await this.commit((tasks) => {
			tasks.set(id, withPhase(t, phase));
		});
		this.setPhase(id, phase);
		this.scheduleNextTimer();
		this.changed();
		return { ...t };
	}

	async rebind(
		id: string,
		binding: { conversationId?: string; sessionFile?: string; ownConversation?: boolean },
	): Promise<boolean> {
		const early = this.tasks.get(id);
		if (!early || early.target === "canvas") return false;
		let changed = false;

		await this.commit((tasks) => {
			const prev = tasks.get(id);
			if (!prev || prev.target === "canvas") return;
			const t = { ...prev };
			let dirty = false;
			if (binding.conversationId !== undefined) {
				const v = String(binding.conversationId ?? "")
					.trim()
					.slice(0, 128);
				if (v !== t.conversationId) {
					t.conversationId = v;
					dirty = true;
				}
			}
			if (binding.sessionFile !== undefined) {
				const v = String(binding.sessionFile ?? "")
					.trim()
					.slice(0, 1024);
				if (v !== (t.sessionFile ?? "")) {
					t.sessionFile = v;
					dirty = true;
				}
			}
			if (binding.ownConversation !== undefined && binding.ownConversation !== t.ownConversation) {
				t.ownConversation = binding.ownConversation;
				dirty = true;
			}
			if (!dirty) return;
			t.updatedAt = Date.now();
			tasks.set(id, t);
			changed = true;
		});
		if (changed) this.changed();
		return changed;
	}

	async tick(now = Date.now()): Promise<void> {
		const dueTasks: Array<{ task: StoredTask; next: number }> = [];
		for (const task of this.tasks.values()) {
			if (!task.enabled) continue;
			const next = this.phaseOf(task, now);
			if (next === null) continue;
			if (this.running.has(task.id)) {

				if (!task.oneShot && next <= now) {
					const nextSlot = nextSlotFrom(task, next, now);
					if (nextSlot !== null) {
						this.setPhase(task.id, nextSlot);
						if (!this.postponed.has(task.id)) {
							this.postponed.add(task.id);
							this.announce(postponedNotice(task, nextSlot));
						}
						this.changed();
					} else {
						this.setPhase(task.id, null);
						this.changed();
					}
				}
				continue;
			}
			if (next <= now) {
				dueTasks.push({ task, next });
			}
		}

		dueTasks.sort((a, b) => a.next - b.next);
		for (const { task, next } of dueTasks) {
			if (this.running.size >= this.maxConcurrentRuns) {

				this.capRetryAt = now + CAP_RETRY_MS;
				break;
			}

			void this.track(this.fire(task.id, false, next)).catch((err) => this.reportFailure(err));
		}
	}

	async runNow(id: string): Promise<SchedulerExecutorResult> {
		const task = this.tasks.get(id);
		if (!task) return { ok: false, error: pick(this.lang(), "任务不存在", "Task not found") };
		if (this.running.has(id)) return { ok: false, error: pick(this.lang(), "任务正在执行中", "Task is running") };

		if (this.running.size >= this.maxConcurrentRuns) {
			return {
				ok: false,
				error: pick(
					this.lang(),
					`并发上限已满（最多 ${this.maxConcurrentRuns} 个任务同时执行），请等其中一轮结束再试`,
					`Concurrency limit reached (at most ${this.maxConcurrentRuns} tasks run at once); wait for one to finish and try again`,
				),
			};
		}
		return this.track(this.fire(id, true));
	}

	private async fire(id: string, manual: boolean, triggerAt?: number): Promise<SchedulerExecutorResult> {
		const task = this.tasks.get(id);
		if (!task) return { ok: false, error: pick(this.lang(), "任务不存在", "Task not found") };
		const executor = this.opts.executor;
		const startedAt = Date.now();

		const occurrence: SchedulerOccurrence = {
			runId: `run-${randomOccurrenceId()}`,
			scheduledFor: triggerAt !== undefined ? Math.max(0, triggerAt) : startedAt,

			...(manual ? { manual: true as const } : {}),
		};
		const scheduleBase = triggerAt !== undefined ? Math.max(triggerAt, startedAt) : startedAt;

		const scheduleKeyAtStart = scheduleKey(task);

		const prevNextFire = this.nextFire.get(id) ?? task.nextFireAt ?? null;

		const budgetMs = runBudgetMsFor(task, this.maxRunMs);
		const run = createSchedulerRunScope({
			taskId: id,
			maxRunMs: budgetMs,
			...(this.root ? { parent: this.root } : {}),
		});
		this.running.set(id, { runId: occurrence.runId, startedAt, scope: run });
		if (!task.oneShot && !manual) {
			const nextSlot = nextSlotFrom(task, occurrence.scheduledFor, scheduleBase);
			if (nextSlot !== null) this.nextFire.set(id, nextSlot);
			else this.nextFire.delete(id);
		}
		let startRowFound = false;
		let startFailure: unknown;
		try {

			await this.commit((tasks) => {
				const latest = tasks.get(id);

				if (!latest) return false;
				const phase = this.nextFire.get(id) ?? null;
				const row = withPhase(
					{
						...latest,
						occurrence,
						...(task.origin && task.startedAt === undefined ? { startedAt } : {}),
					},
					phase,
				);
				tasks.set(id, row);
				startRowFound = true;
				return true;
			});
		} catch (err) {
			startFailure = err;
		}

		const startPersisted = !startFailure && startRowFound;
		if (!startPersisted) {

			run.dispose(startFailure ? "scheduler:persist-failed" : "scheduler:task-removed");
			if (this.running.get(id)?.scope === run) this.running.delete(id);

			if (prevNextFire === null) this.nextFire.delete(id);
			this.scheduleNextTimer();
			if (!startFailure)
				return { ok: false, error: pick(this.lang(), "任务已被删除，本次未执行", "Task was deleted; it did not run") };
			this.reportFailure(startFailure);
			const persistError = `Failed to persist scheduled-task start: ${String(startFailure)}`;
			this.announce(triggerFailedNotice(task, manual, persistError));
			return { ok: false, error: persistError };
		}
		this.changed();
		let result: SchedulerExecutorResult;

		try {
			if (!executor) {
				result = {
					ok: false,
					error: pick(
						this.lang(),
						"调度器执行器未接入（当前引擎不支持定时任务）",
						"Scheduler executor not wired (this engine does not support scheduled tasks)",
					),
				};
			} else if (run.signal.aborted) {

				result = {
					ok: false,
					error: pick(this.lang(), "任务已中止（调度器已停止）", "Task aborted (scheduler stopped)"),
				};
			} else {
				result = await run.wait(
					Promise.resolve().then(() => executor({ ...task }, { signal: run.signal })),
					() => this.announce(budgetExceededNotice(task, budgetMs)),
				);
			}
		} catch (err) {
			result = { ok: false, error: String(err instanceof Error ? err.message : err) };
		} finally {
			run.dispose("settled");
		}

		if (run.budgetExceeded && !result.ok) {
			const zh = isZh(this.lang());
			const timeout = zh
				? `执行超时（超过 ${formatBudget(budgetMs, "zh")}，已请求停止）`
				: `Run timed out (exceeded ${formatBudget(budgetMs, "en")}; stop requested)`;
			result = {
				...result,
				error: [timeout, result.error ?? ""].filter(Boolean).join(zh ? "：" : ": "),
			};
		}
		const durationMs = Date.now() - startedAt;
		let recorded = true;
		try {
			await this.recordRun(
				id,
				{
					at: Date.now(),
					ok: result.ok,
					...(result.accepted ? { accepted: true as const } : {}),
					durationMs,
					target: task.target ?? "conversation",
					...(task.graphId ? { graphId: task.graphId } : {}),

					runId: result.runId ?? occurrence.runId,
					scheduledFor: occurrence.scheduledFor,
					...(result.conversationId ? { conversationId: result.conversationId } : {}),
					...(result.sessionFile ? { sessionFile: result.sessionFile } : {}),
					...(result.error ? { error: result.error.slice(0, 500) } : {}),
					...(manual ? { manual } : {}),
				},
				occurrence.runId,
			);
		} catch (err) {

			recorded = false;
			result = {
				ok: false,
				error: `Failed to persist scheduled-task run: ${String(err instanceof Error ? err.message : err)}`,
			};
			this.reportFailure(err);
		}
		await this.finalizeRun({ task, id, manual, occurrence, scheduleKeyAtStart, ok: result.ok, recorded });
		if (result.ok) {

			this.announce(runSettledNotice(task, { manual, accepted: result.accepted === true, durationMs }));
		} else {
			this.announce(runFailedNotice(task, { manual, error: result.error }));
		}
		return result;
	}

	private async finalizeRun(input: {
		task: StoredTask;
		id: string;
		manual: boolean;
		occurrence: SchedulerOccurrence;
		scheduleKeyAtStart: string;
		ok: boolean;
		recorded: boolean;
	}): Promise<void> {
		const { task, id, manual, occurrence, scheduleKeyAtStart, ok, recorded } = input;

		const ownsSlot = this.running.get(id)?.runId === occurrence.runId;
		this.postponed.delete(id);
		try {
			const cur = this.tasks.get(id);
			if (!ownsSlot) return;
			if (cur && task.oneShot) {

				if (manual) return;
				this.setPhase(id, null);

				if (recorded && ok) await this.remove(id);
				else if (cur.enabled) await this.setEnabled(id, false);
			} else if (cur && cur.enabled && !manual) {
				const now = Date.now();
				const currentNext = this.nextFire.get(id) ?? cur.nextFireAt;
				if (scheduleKey(cur) !== scheduleKeyAtStart) {

					this.setPhase(id, computeNextFire(cur, now));
				} else if (currentNext === undefined || currentNext <= now) {

					this.setPhase(id, nextSlotFrom(cur, occurrence.scheduledFor, now));
				}
			}
		} finally {

			if (ownsSlot) this.running.delete(id);
			if (this.running.size < this.maxConcurrentRuns) this.capRetryAt = 0;
			this.scheduleNextTimer();
			this.changed();
		}
	}

	private async recordRun(id: string, run: SchedulerRunRecord, occurrenceRunId = run.runId): Promise<void> {
		if (!this.tasks.has(id)) return;

		const execute = async () => {
			if (!this.tasks.has(id)) return;
			const current = this.tasks.get(id)?.occurrence;
			if (current && occurrenceRunId && current.runId !== occurrenceRunId) return;
			this.persistRunAndClearOccurrence(id, run);
			const next = new Map(this.tasks);
			const t = next.get(id);
			if (!t) return;
			const { occurrence: _settled, ...rest } = t;
			next.set(id, { ...rest, history: [run, ...sanitizeHistory(t.history)].slice(0, SCHEDULER_HISTORY_MAX) });
			this.tasks = next;
		};
		const chained = this.chain.then(execute, execute);
		this.chain = chained.catch(() => {});
		return chained;
	}

	private markOneShotMissed(id: string, slot: number): void {
		const task = this.tasks.get(id);
		if (!task) return;
		const run = missedRunRecord(task, slot, this.lang());
		const next = new Map(this.tasks);
		next.set(
			id,
			withPhase(
				{
					...task,
					enabled: false,
					updatedAt: Date.now(),
					history: [run, ...sanitizeHistory(task.history)].slice(0, SCHEDULER_HISTORY_MAX),
				},
				null,
			),
		);

		this.tasks = next;
		this.nextFire.delete(id);
		const chained = this.commit((tasks) => {
			const row = tasks.get(id);
			if (!row) return false;
			tasks.set(id, { ...row });
			return true;
		});
		chained.catch((err) => this.reportFailure(err));
		this.queueSettledRun(id, run);
		this.announce(missedOneShotNotice(task, slot));

		this.changed();
	}

	private reconcileInterruptedRuns(): void {
		const pending = [...this.tasks.values()].filter((task) => task.occurrence);
		if (pending.length === 0) return;
		const next = new Map(this.tasks);
		for (const task of pending) {
			const lost = task.occurrence!;
			this.announce(interruptedRunNotice(task, lost));
			const run = lostRunRecord(task, lost, this.lang());
			const { occurrence: _lost, ...rest } = task;
			next.set(task.id, {
				...rest,
				history: [run, ...sanitizeHistory(task.history)].slice(0, SCHEDULER_HISTORY_MAX),
			});
			this.queueSettledRun(task.id, run);
		}

		this.tasks = next;
		this.changed();
	}
}

function lostRunRecord(task: StoredTask, lost: SchedulerOccurrence, lang: string): SchedulerRunRecord {
	return {
		at: lost.scheduledFor,
		ok: false,
		durationMs: 0,
		runId: lost.runId,
		scheduledFor: lost.scheduledFor,
		...(task.target ? { target: task.target } : {}),
		...(task.graphId ? { graphId: task.graphId } : {}),

		...(lost.manual ? { manual: true as const } : {}),
		error: pick(lang, SCHEDULER_LOST_RUN_ERROR, "Outcome unknown (process interrupted without a final record)"),
	};
}

function missedRunRecord(task: StoredTask, slot: number, lang: string): SchedulerRunRecord {
	return {
		at: slot,
		ok: false,
		durationMs: 0,
		runId: `run-${randomOccurrenceId()}`,
		scheduledFor: slot,
		...(task.target ? { target: task.target } : {}),
		...(task.graphId ? { graphId: task.graphId } : {}),
		error: pick(lang, SCHEDULER_MISSED_RUN_ERROR, "Missed trigger (one-shot tasks are not caught up after downtime)"),
	};
}

function lastPlannedSlot(task: StoredTask): number | null {
	for (const run of task.history ?? []) {
		if (run.manual) continue;
		const slot = typeof run.scheduledFor === "number" && Number.isFinite(run.scheduledFor) ? run.scheduledFor : run.at;
		if (typeof slot === "number" && Number.isFinite(slot)) return slot;
	}
	return null;
}

function patchBase(latest: StoredTask, input: SchedulerTaskInput): SchedulerTaskInput {
	const base: SchedulerTaskInput = { ...latest };
	for (const [key, value] of Object.entries(input)) {
		if (value !== undefined) (base as Record<string, unknown>)[key] = value;
	}
	if (input.target === undefined && input.graphId !== undefined) delete base.target;
	return base;
}

function withPhase(row: StoredTask, phase: number | null): StoredTask {
	const next: StoredTask = { ...row };
	if (phase === null) delete next.nextFireAt;
	else next.nextFireAt = phase;
	return next;
}

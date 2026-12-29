import type { ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import type { WriteStream } from "node:fs";
import { sleep } from "../async-utils.js";
import { MAX_BACKGROUND_TIMEOUT_SEC } from "../bash-timeout.js";
import { pidAlive } from "../process-utils.js";
import { spawnChild, type SpawnedChild } from "../spawn-child.js";
import {
	ensureTaskDir,
	listTaskMetadata,
	ORPHAN_OUTPUT_GRACE_MS,
	outputSize,
	readFromOffset,
	readTailText,
	removeTaskFiles,
	sweepOrphanOutputs,
	taskPaths,
	writeTaskMetadata,
} from "./durable.js";
import { bootCommand } from "./shell.js";
import {
	isTerminalStatus,
	type BgTaskReason,
	type BgTaskRegistryOptions,
	type BgTaskSnapshot,
	type BgTaskSpec,
} from "./types.js";

const FIRST_OUTPUT_WAIT_MS = 600;
const TAIL_DEFAULT = 40;

const TICK_MS = 1000;

const EXIT_DRAIN_MS = 1000;

const MAX_TIMER_MS = 2_147_483_647;

const DEFAULT_READ_CONSUMER = "default";

const DEFAULT_MAX_RETAINED = 200;

const FOREGROUND_GARBAGE_MS = 5 * 60_000;

type KillReason = "killed" | "timeout" | "idle";

function progressNotifySecOf(spec: BgTaskSpec): number {
	return Math.max(0, Math.floor(spec.progressNotifySec ?? 0));
}

function reasonFor(record: TaskRecord): BgTaskReason {
	if (record.killReason === "timeout") return "timeout";
	if (record.killReason === "idle") return "idle";
	if (record.killReason === "killed") return "killed";
	const error = record.snapshot.error;
	if (error?.startsWith("spawn failed") || error?.startsWith("SPAWN_ERROR")) return "spawn-error";
	return "exit";
}

interface TaskRecord {
	snapshot: BgTaskSnapshot;
	child?: ChildProcess;
	stop?: SpawnedChild["stop"];
	stream?: WriteStream;
	timeoutSec: number;
	idleTimeoutSec: number;
	progressNotifySec: number;
	lastOutputAt: number;

	exitedAt?: number;
	exitCode?: number | null;
	exitSignal?: string | null;
	killReason?: KillReason;

	writeChain?: Promise<void>;

	closing?: boolean;

	finalized?: Promise<void>;

	headerBytes: number;

	readCursors: Map<string, number>;
	waiters: Array<(snap: BgTaskSnapshot) => void>;
}

export class BgTaskRegistry {
	private readonly tasks = new Map<string, TaskRecord>();
	private seq = 0;
	private disposed = false;

	private ticker: ReturnType<typeof setInterval> | null = null;
	private readonly opts: BgTaskRegistryOptions;
	private readonly now: () => number;

	constructor(opts: BgTaskRegistryOptions) {
		this.opts = opts;
		this.now = opts.now ?? Date.now;
		this.reconcile();
	}

	setHooks(hooks: Pick<BgTaskRegistryOptions, "onChange" | "onTerminal" | "onProgress">): void {
		if (hooks.onChange) this.opts.onChange = hooks.onChange;
		if (hooks.onTerminal) this.opts.onTerminal = hooks.onTerminal;
		if (hooks.onProgress) this.opts.onProgress = hooks.onProgress;
	}

	get size(): number {
		let n = 0;
		for (const record of this.tasks.values()) {
			if (record.snapshot.status === "running" && !record.snapshot.foreground) n++;
		}
		return n;
	}

	start(spec: BgTaskSpec): BgTaskSnapshot {
		if (this.disposed) throw new Error("Background task registry is disposed");
		const command = String(spec.command ?? "").trim();
		if (!command) throw new Error("background task requires a non-empty command");
		const dir = ensureTaskDir(this.opts.dir());
		const id = `${Date.now().toString(36)}${(++this.seq).toString(36).padStart(2, "0")}`;
		const name = (spec.name ?? command).replace(/\s+/g, " ").trim().slice(0, 120) || command.slice(0, 120);
		const { metadataPath, outputPath } = taskPaths(dir, id);
		const startedAt = this.now();
		const timeoutSec = Math.min(Math.max(0, Math.floor(spec.timeoutSec ?? 0)), MAX_BACKGROUND_TIMEOUT_SEC);
		const record: TaskRecord = {
			snapshot: {
				id,
				name,
				command,
				status: "running",
				cwd: spec.cwd,
				outputPath,
				metadataPath,
				startTime: startedAt,
				...(spec.foreground ? { foreground: true } : {}),
				...(spec.origin ? { origin: spec.origin } : {}),
				...(spec.clientId ? { clientId: spec.clientId } : {}),
				notified: false,
				bytesWritten: 0,
				timeoutSec,
				...(progressNotifySecOf(spec) ? { notificationTimeoutSec: progressNotifySecOf(spec) } : {}),
			},
			timeoutSec,
			idleTimeoutSec: Math.max(0, Math.floor(spec.idleTimeoutSec ?? 0)),
			progressNotifySec: Math.max(0, Math.floor(spec.progressNotifySec ?? 0)),
			lastOutputAt: startedAt,
			headerBytes: 0,
			readCursors: new Map(),
			waiters: [],
		};
		this.tasks.set(id, record);
		void this.persist(record);

		const stream = createWriteStream(outputPath, { flags: "a" });

		stream.on("error", (error) => {
			console.error(`[bg-task] output stream error (${id}): ${error.message}`);
		});
		record.stream = stream;
		const header = `[bg-task] ${new Date(startedAt).toISOString()} cwd=${spec.cwd} timeout=${timeoutSec}s\n$ ${command}\n`;
		stream.write(header);
		record.headerBytes = Buffer.byteLength(header);

		let spawned: SpawnedChild;
		try {
			const target = bootCommand(command);
			spawned = spawnChild({
				cmd: target.file,
				args: target.args,
				cwd: spec.cwd,

				stdio: ["pipe", "pipe", "pipe"],
				env: { PAGER: "cat", GIT_PAGER: "cat", CI: process.env.CI ?? "true" },
			});
		} catch (error) {
			this.finalize(record, "failed", {
				error: `spawn failed: ${(error as Error).message}`,
				reason: "spawn-error",
			});
			return this.copy(record);
		}

		const child = spawned.child;
		child.stdin?.on("error", () => {});
		record.child = child;
		record.stop = spawned.stop;
		record.snapshot.pid = child.pid ?? undefined;
		void this.persist(record);

		const onData = (chunk: Buffer | string) => {
			record.lastOutputAt = this.now();
			this.writeOutput(record, String(chunk));
		};

		child.stdout?.setEncoding("utf8");
		child.stderr?.setEncoding("utf8");
		child.stdout?.on("data", onData);
		child.stderr?.on("data", onData);
		child.once("error", (error) => {
			this.writeOutput(record, `\n[bg-task] SPAWN_ERROR ${error.message}\n`);
			this.finalize(record, "failed", { error: error.message, reason: "spawn-error" });
		});

		child.once("exit", (code, signal) => {
			record.exitedAt = this.now();
			record.exitCode = code ?? null;
			record.exitSignal = signal ?? null;
		});
		child.once("close", (code, signal) => {
			record.exitedAt ??= this.now();
			record.exitCode ??= code ?? null;
			record.exitSignal ??= signal ?? null;
			this.finalize(record, this.statusForClose(record, record.exitCode ?? code), {
				exitCode: record.exitCode ?? code ?? null,
				signal: record.exitSignal ?? signal ?? null,
			});
		});
		this.ensureTicker();

		if (!spec.foreground) this.opts.onChange?.();
		return this.copy(record);
	}

	list(): BgTaskSnapshot[] {
		return this.sorted().filter((task) => task.status === "running");
	}

	listAll(): BgTaskSnapshot[] {
		return this.sorted();
	}

	get(id: string): BgTaskSnapshot | undefined {
		const record = this.tasks.get(id);
		return record ? this.copy(record) : undefined;
	}

	tail(id: string, lines = TAIL_DEFAULT): string {
		const record = this.tasks.get(id);
		return record ? readTailText(record.snapshot.outputPath, lines) : "";
	}

	readNew(id: string, opts: { advance?: boolean; consumer?: string } = {}): string {
		const record = this.tasks.get(id);
		if (!record) return "";
		const key = opts.consumer || DEFAULT_READ_CONSUMER;
		const { text, next, pending } = readFromOffset(record.snapshot.outputPath, record.readCursors.get(key) ?? 0);
		if (opts.advance !== false) record.readCursors.set(key, next);
		const body = text.trimEnd();
		if (pending <= 0) return body;
		return `${body}${body ? "\n" : ""}[bg-task] ${pending} more bytes pending; call bg_task(action="status", incremental=true) again to continue`;
	}

	async awaitFirstOutput(id: string, ms = FIRST_OUTPUT_WAIT_MS): Promise<string> {
		const record = this.tasks.get(id);
		if (!record) return "";
		const readBody = (): string => readFromOffset(record.snapshot.outputPath, record.headerBytes).text.trimEnd();
		const deadline = Date.now() + Math.max(0, ms);
		while (Date.now() < deadline) {
			const text = readBody();
			if (text) return text;
			if (isTerminalStatus(record.snapshot.status)) break;
			await sleep(100);
		}
		return readBody();
	}

	async awaitCompletionOrTimeout(
		id: string,
		waitMs: number,
		signal?: AbortSignal,
	): Promise<{ completed: boolean; snapshot?: BgTaskSnapshot; tail: string }> {
		const record = this.tasks.get(id);
		if (!record) return { completed: true, tail: "" };
		if (isTerminalStatus(record.snapshot.status)) {
			return { completed: true, snapshot: this.copy(record), tail: readTailText(record.snapshot.outputPath, 200) };
		}

		const waitMsClamped = Math.min(Math.max(0, waitMs), MAX_TIMER_MS);
		return await new Promise((resolvePromise) => {
			let settled = false;

			let timer: ReturnType<typeof setTimeout> | undefined;
			const finishWait = (completed: boolean, snap?: BgTaskSnapshot) => {
				if (settled) return;
				settled = true;
				if (timer !== undefined) clearTimeout(timer);
				signal?.removeEventListener("abort", onAbort);
				const idx = record.waiters.indexOf(onExit);
				if (idx >= 0) record.waiters.splice(idx, 1);
				resolvePromise({
					completed,
					snapshot: snap ?? this.copy(record),
					tail: readTailText(record.snapshot.outputPath, completed ? 200 : TAIL_DEFAULT),
				});
			};
			const onExit = (snap: BgTaskSnapshot) => finishWait(true, snap);
			const onAbort = () => {
				this.stop(id);
				finishWait(false);
			};
			record.waiters.push(onExit);
			if (signal?.aborted) {
				onAbort();
				return;
			}
			signal?.addEventListener("abort", onAbort, { once: true });
			timer = setTimeout(() => finishWait(false), waitMsClamped);
			timer.unref?.();
		});
	}

	writeInput(id: string, input: string): { ok: boolean; error?: string } {
		const record = this.tasks.get(id);
		if (!record) return { ok: false, error: `Job "${id}" not found` };
		if (record.snapshot.status !== "running") {
			return { ok: false, error: `Job "${id}" is not running (status=${record.snapshot.status})` };
		}
		const stdin = record.child?.stdin;
		if (!stdin || !stdin.writable || stdin.destroyed) {
			return { ok: false, error: `Job "${id}" stdin is not writable` };
		}
		stdin.write(input);
		return { ok: true };
	}

	stop(id: string): boolean {
		const record = this.tasks.get(id);
		if (!record || record.snapshot.status !== "running") return false;
		record.killReason ??= "killed";
		const pid = record.snapshot.pid ?? 0;
		if (pid > 1 && record.stop) {
			void record
				.stop()
				.catch(() => {})
				.finally(() => {

					setTimeout(() => {
						const cur = this.tasks.get(id);
						if (!cur || cur.snapshot.status !== "running") return;
						if ((cur.snapshot.pid ?? 0) > 1 && cur.stop) void cur.stop().catch(() => {});
						setTimeout(() => {
							const again = this.tasks.get(id);
							if (again && again.snapshot.status === "running") {
								this.finalize(again, again.killReason === "killed" ? "killed" : "failed", { exitCode: null });
							}
						}, 3000).unref?.();
					}, 4000).unref?.();
				});
		} else {
			this.finalize(record, record.killReason === "killed" ? "killed" : "failed", { exitCode: null });
		}
		return true;
	}

	forget(id: string): boolean {
		const record = this.tasks.get(id);
		if (!record || !isTerminalStatus(record.snapshot.status)) return false;
		const hidden = record.snapshot.foreground === true;
		this.tasks.delete(id);
		removeTaskFiles(this.opts.dir(), id);

		if (!hidden) this.opts.onChange?.();
		return true;
	}

	pruneTerminalOlderThan(
		olderThanMs: number,
		opts: { now?: number; include?: (task: BgTaskSnapshot) => boolean } = {},
	): string[] {
		if (!Number.isFinite(olderThanMs) || olderThanMs <= 0) return [];
		const now = opts.now ?? this.now();
		const removed: string[] = [];
		// eslint-disable-next-line unicorn/no-useless-spread -- snapshot: 循环里会删自身
		for (const record of [...this.tasks.values()]) {
			const snapshot = record.snapshot;
			if (!isTerminalStatus(snapshot.status)) continue;
			if (opts.include && !opts.include(snapshot)) continue;
			const endedAt = snapshot.endTime ?? snapshot.startTime;
			if (!Number.isFinite(endedAt) || now - endedAt < olderThanMs) continue;
			this.tasks.delete(snapshot.id);
			removeTaskFiles(this.opts.dir(), snapshot.id);
			removed.push(snapshot.id);
		}
		if (removed.length > 0) this.opts.onChange?.();
		return removed;
	}

	async stopAndWait(id: string, timeoutMs = 8000): Promise<{ ok: boolean; exited: boolean; timedOut: boolean }> {
		const record = this.tasks.get(id);
		if (!record) return { ok: false, exited: true, timedOut: false };
		if (record.snapshot.status !== "running") return { ok: false, exited: true, timedOut: false };
		this.stop(id);
		const deadline = Date.now() + Math.max(1000, timeoutMs);
		while (Date.now() < deadline) {
			const cur = this.tasks.get(id);
			if (!cur || cur.snapshot.status !== "running") return { ok: true, exited: true, timedOut: false };
			const pid = cur.snapshot.pid ?? 0;
			if (pid > 1 && !pidAlive(pid)) {
				const grace = Date.now() + 1500;
				while (Date.now() < grace) {
					const again = this.tasks.get(id);
					if (!again || again.snapshot.status !== "running") return { ok: true, exited: true, timedOut: false };
					await sleep(200);
				}
				const still = this.tasks.get(id);
				if (still && still.snapshot.status === "running") {
					this.finalize(still, still.killReason === "killed" ? "killed" : "failed", { exitCode: null });
				}
				return { ok: true, exited: true, timedOut: false };
			}
			await sleep(250);
		}
		return { ok: true, exited: false, timedOut: true };
	}

	stopAll(): string[] {
		const ids = [...this.tasks.values()]
			.filter((record) => record.snapshot.status === "running")
			.map((record) => record.snapshot.id);
		for (const id of ids) this.stop(id);
		return ids;
	}

	async dispose(): Promise<void> {
		this.disposed = true;
		this.stopTicker();
		const records = [...this.tasks.values()];

		for (const record of records) {
			if (record.snapshot.status !== "running" || record.exitedAt !== undefined) continue;
			record.killReason ??= "killed";
		}
		const stops: Promise<unknown>[] = [];
		for (const record of records) {
			if ((record.snapshot.pid ?? 0) > 1 && record.stop) stops.push(record.stop().catch(() => false));
		}
		await Promise.allSettled(stops);
		for (const record of records) {
			if (record.snapshot.status !== "running") continue;

			this.finalize(record, this.statusForClose(record, record.exitCode ?? null), {
				exitCode: record.exitCode ?? null,
				signal: record.exitSignal ?? null,
			});
		}

		await Promise.allSettled(records.map((record) => record.finalized ?? Promise.resolve()));

		await Promise.allSettled(records.map((record) => record.writeChain ?? Promise.resolve()));
	}

	private reconcile(): void {
		let tasks: BgTaskSnapshot[];
		try {
			tasks = listTaskMetadata(this.opts.dir());
		} catch {
			return;
		}
		for (const task of tasks) {

			if (task.foreground === true) {
				removeTaskFiles(this.opts.dir(), task.id);
				continue;
			}
			if (isTerminalStatus(task.status)) {
				this.tasks.set(task.id, this.detachedRecord(task));
				continue;
			}
			const pid = task.pid ?? 0;
			const alive = pid > 1 && pidAlive(pid);
			const recovered: BgTaskSnapshot = {
				...task,
				status: "failed",

				bytesWritten: outputSize(task.outputPath),
				error: alive
					? "server restarted: process is still alive but not owned by this server (not adopted)"
					: "server restarted before the task finished (process not adopted)",
			};
			const record = this.detachedRecord(recovered);
			this.tasks.set(recovered.id, record);
			void this.persist(record);
		}

		try {
			sweepOrphanOutputs(this.opts.dir(), { staleBefore: this.now() - ORPHAN_OUTPUT_GRACE_MS });
		} catch {}
		this.pruneTerminal();
	}

	private detachedRecord(snapshot: BgTaskSnapshot): TaskRecord {
		return {
			snapshot,
			timeoutSec: snapshot.timeoutSec,
			idleTimeoutSec: 0,
			progressNotifySec: 0,
			lastOutputAt: snapshot.startTime,
			headerBytes: 0,
			readCursors: new Map(),
			waiters: [],
		};
	}

	private ensureTicker(): void {
		if (this.ticker || this.disposed) return;
		this.ticker = setInterval(() => this.tick(), TICK_MS);
		this.ticker.unref?.();
	}

	private stopTicker(): void {
		if (!this.ticker) return;
		clearInterval(this.ticker);
		this.ticker = null;
	}

	private tick(): void {
		let running = false;
		// eslint-disable-next-line unicorn/no-useless-spread -- snapshot: check() 可能同步 finalize 掉自己
		for (const record of [...this.tasks.values()]) {
			if (record.snapshot.status !== "running") continue;
			running = true;
			this.check(record);
		}
		if (!running) this.stopTicker();
	}

	private check(record: TaskRecord): void {
		const snapshot = record.snapshot;
		if (snapshot.status !== "running") return;
		const now = this.now();

		if (record.exitedAt !== undefined && now - record.exitedAt >= EXIT_DRAIN_MS) {
			if (record.stream && !record.stream.writableEnded) {
				this.writeOutput(
					record,
					`\n[bg-task] process exited; stopped collecting output after ${EXIT_DRAIN_MS}ms (a child process may still hold the pipe)\n`,
				);
			}
			this.finalize(record, this.statusForClose(record, record.exitCode ?? null), {
				exitCode: record.exitCode ?? null,
				signal: record.exitSignal ?? null,
			});
			return;
		}
		if (record.killReason) return;
		if (record.timeoutSec > 0 && now - snapshot.startTime >= record.timeoutSec * 1000) {
			snapshot.error = `timeout after ${record.timeoutSec}s`;
			record.killReason = "timeout";
			this.stop(snapshot.id);
			return;
		}
		if (record.idleTimeoutSec > 0 && now - record.lastOutputAt >= record.idleTimeoutSec * 1000) {
			snapshot.error = `no output for ${record.idleTimeoutSec}s (idle watchdog)`;
			record.killReason = "idle";
			this.stop(snapshot.id);
			return;
		}
		if (
			record.progressNotifySec > 0 &&
			!snapshot.notified &&

			!snapshot.foreground &&
			now - snapshot.startTime >= record.progressNotifySec * 1000
		) {
			snapshot.notified = true;
			void this.persist(record);
			try {
				this.opts.onProgress?.(this.copy(record), readTailText(snapshot.outputPath, 20));
			} catch {}
		}
	}

	private statusForClose(record: TaskRecord, code: number | null): "completed" | "failed" | "killed" {
		if (record.killReason === "timeout" || record.killReason === "idle") return "failed";
		if (record.killReason === "killed") return "killed";
		return code === 0 ? "completed" : "failed";
	}

	private finalize(
		record: TaskRecord,
		status: "completed" | "failed" | "killed",
		extra: { exitCode?: number | null; signal?: string | null; error?: string; reason?: BgTaskReason } = {},
	): void {
		const snapshot = record.snapshot;
		if (isTerminalStatus(snapshot.status) || record.closing) return;
		record.closing = true;

		let release: (() => void) | undefined;
		record.finalized = new Promise<void>((resolve) => {
			release = resolve;
		});

		this.writeOutput(
			record,
			`\n[bg-task] ${status} exit=${extra.exitCode === null ? "null" : (extra.exitCode ?? "?")}\n`,
		);

		let settled = false;
		const done = (): void => {
			if (settled) return;
			settled = true;
			snapshot.status = status;
			snapshot.endTime = this.now();

			snapshot.reason = extra.reason ?? reasonFor(record);
			if (extra.exitCode !== undefined) snapshot.exitCode = extra.exitCode;
			if (extra.signal !== undefined && extra.signal !== null) snapshot.signal = extra.signal;
			if (extra.error) snapshot.error = extra.error;
			else if (status === "failed" && !snapshot.error) {
				snapshot.error = `exited with code ${snapshot.exitCode === null ? "null" : (snapshot.exitCode ?? "unknown")}`;
			}
			snapshot.bytesWritten = outputSize(snapshot.outputPath);
			const tail = readTailText(snapshot.outputPath, 20);
			const waiters = record.waiters.splice(0);
			const hadWaiters = waiters.length > 0;
			void this.persist(record);
			this.pruneTerminal();
			for (const wake of waiters) {
				try {
					wake(this.copy(record));
				} catch {}
			}

			release?.();

			if (this.disposed) return;

			if (snapshot.foreground === true) return;
			this.opts.onChange?.();
			if (!hadWaiters) {
				try {
					this.opts.onTerminal?.(this.copy(record), tail);
				} catch {}
			}
		};
		if (record.stream && !record.stream.writableEnded) {

			record.stream.once("close", done);
			record.stream.end(done);
		} else done();
	}

	promote(id: string): boolean {
		const record = this.tasks.get(id);
		if (!record || record.snapshot.foreground !== true) return false;
		delete record.snapshot.foreground;
		void this.persist(record);
		this.opts.onChange?.();
		if (isTerminalStatus(record.snapshot.status)) {
			try {
				this.opts.onTerminal?.(this.copy(record), readTailText(record.snapshot.outputPath, 20));
			} catch {}
		}
		return true;
	}

	private writeOutput(record: TaskRecord, text: string): void {
		const stream = record.stream;
		if (!stream || stream.writableEnded || stream.destroyed) return;
		stream.write(text);
	}

	private copy(record: TaskRecord): BgTaskSnapshot {
		return { ...record.snapshot };
	}

	private sorted(): BgTaskSnapshot[] {

		const all = [...this.tasks.values()]
			.filter((record) => record.snapshot.foreground !== true)
			.map((record) => this.copy(record));
		all.sort((a, b) => {
			const ar = a.status === "running" ? 0 : 1;
			const br = b.status === "running" ? 0 : 1;
			if (ar !== br) return ar - br;
			return b.startTime - a.startTime || b.id.localeCompare(a.id);
		});
		return all;
	}

	private pruneTerminal(): void {
		const now = this.now();

		// eslint-disable-next-line unicorn/no-useless-spread -- snapshot: 循环里会删自身
		for (const record of [...this.tasks.values()]) {
			const snap = record.snapshot;
			if (snap.foreground !== true || !isTerminalStatus(snap.status)) continue;
			if (now - (snap.endTime ?? snap.startTime) < FOREGROUND_GARBAGE_MS) continue;
			this.tasks.delete(snap.id);
			removeTaskFiles(this.opts.dir(), snap.id);
		}
		const max = Math.max(1, Math.floor(this.opts.maxRetained ?? DEFAULT_MAX_RETAINED));
		const terminal = [...this.tasks.values()]
			.filter((record) => isTerminalStatus(record.snapshot.status) && record.snapshot.foreground !== true)

			.sort((a, b) => (b.snapshot.endTime ?? b.snapshot.startTime) - (a.snapshot.endTime ?? a.snapshot.startTime));
		for (const record of terminal.slice(max)) {
			this.tasks.delete(record.snapshot.id);
			removeTaskFiles(this.opts.dir(), record.snapshot.id);
		}
	}

	private persist(record: TaskRecord): Promise<void> {

		if (record.snapshot.foreground === true) return record.writeChain ?? Promise.resolve();
		const next = (record.writeChain ?? Promise.resolve()).then(async () => {
			try {
				await writeTaskMetadata(this.copy(record));
			} catch (error) {
				console.error(`[bg-task] metadata write failed (${record.snapshot.id}): ${(error as Error).message}`);
			}

			if (this.tasks.get(record.snapshot.id) !== record) removeTaskFiles(this.opts.dir(), record.snapshot.id);
		});
		record.writeChain = next;
		return next;
	}
}

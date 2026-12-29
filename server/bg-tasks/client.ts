import type { BackgroundJobInfo } from "../core/runtime/contracts/background.js";
import type { BgTaskSnapshot, BgTaskSpec } from "./types.js";
import type { BgTaskRegistry } from "./registry.js";
import type { BackgroundJobsPort, JobRegistrySpec } from "./port.js";

export function toJobInfo(task: BgTaskSnapshot): BackgroundJobInfo {
	return {
		id: task.id,
		pid: task.pid ?? 0,
		command: task.command,
		label: task.name,
		cwd: task.cwd,
		...(task.origin ? { origin: task.origin } : {}),
		since: task.startTime,
		logPath: task.outputPath,
		state: task.status === "running" ? "running" : "exited",
		exitCode: task.exitCode ?? null,
		...(task.status === "running" ? {} : { reason: task.reason ?? defaultReason(task) }),
	};
}

function defaultReason(task: BgTaskSnapshot): NonNullable<BackgroundJobInfo["reason"]> {
	if (task.status === "completed") return "exit";
	if (task.status === "killed") return "killed";
	return "exit";
}

export function toJobSpec(spec: JobRegistrySpec, clientId?: string): BgTaskSpec {
	return {
		command: spec.command,
		cwd: spec.cwd,
		...(spec.label ? { name: spec.label } : {}),
		...(spec.timeoutSec ? { timeoutSec: spec.timeoutSec } : {}),
		...(spec.idleTimeoutSec ? { idleTimeoutSec: spec.idleTimeoutSec } : {}),
		...(spec.notificationTimeoutSec ? { progressNotifySec: spec.notificationTimeoutSec } : {}),
		...(spec.origin ? { origin: spec.origin } : {}),
		...(spec.foreground ? { foreground: true } : {}),
		...(clientId ? { clientId } : {}),
	};
}

export class ClientJobs implements BackgroundJobsPort {
	private readonly resolveClientId: () => string | undefined;
	private readonly canonicalize: (id: string) => string;

	constructor(
		private readonly registry: BgTaskRegistry,
		clientId?: string | (() => string | undefined),
		canonicalize: (id: string) => string = (id) => id,
	) {
		this.resolveClientId = typeof clientId === "function" ? clientId : () => clientId;
		this.canonicalize = canonicalize;
	}

	private visible(task: BgTaskSnapshot): boolean {
		const id = this.resolveClientId();
		if (id === undefined) return true;
		if (!task.clientId) return false;
		return this.canonicalize(task.clientId) === this.canonicalize(id);
	}

	private mine(): BgTaskSnapshot[] {
		return this.registry.listAll().filter((task) => this.visible(task));
	}

	start(spec: JobRegistrySpec): BgTaskSnapshot {
		return this.registry.start(toJobSpec(spec, this.resolveClientId()));
	}

	list(): BgTaskSnapshot[] {
		return this.registry.list().filter((task) => this.visible(task));
	}

	listAll(): BgTaskSnapshot[] {
		return this.mine();
	}

	get(id: string): BgTaskSnapshot | undefined {
		const task = this.registry.get(id);
		if (!task || !this.visible(task)) return undefined;
		return task;
	}

	private owned(id: string): boolean {
		const task = this.registry.get(id);
		return !!task && this.visible(task);
	}

	tail(id: string, lines?: number): string {
		return this.owned(id) ? this.registry.tail(id, lines) : "";
	}

	readNew(id: string, opts: { advance?: boolean; consumer?: string } = {}): string {
		return this.owned(id) ? this.registry.readNew(id, opts) : "";
	}

	writeInput(id: string, input: string): { ok: boolean; error?: string } {
		return this.owned(id) ? this.registry.writeInput(id, input) : { ok: false, error: `Job "${id}" not found` };
	}

	async awaitFirstOutput(id: string, ms?: number): Promise<string> {
		return this.owned(id) ? await this.registry.awaitFirstOutput(id, ms) : "";
	}

	async awaitCompletionOrTimeout(
		id: string,
		waitMs: number,
		signal?: AbortSignal,
	): Promise<{ completed: boolean; snapshot?: BgTaskSnapshot; tail: string }> {
		if (!this.owned(id)) return { completed: true, tail: "" };
		return await this.registry.awaitCompletionOrTimeout(id, waitMs, signal);
	}

	async runJobWithWait(
		spec: JobRegistrySpec,
		waitMs: number,
		signal?: AbortSignal,
	): Promise<{ completed: boolean; job: BgTaskSnapshot; output: string; aborted?: boolean }> {
		const wait = Number.isFinite(waitMs) && waitMs > 0 ? Math.floor(waitMs) : 0;
		if (wait === 0) return { completed: false, job: this.start({ ...spec, foreground: false }), output: "" };
		const job = this.start({ ...spec, foreground: true });
		const res = await this.registry.awaitCompletionOrTimeout(job.id, wait, signal);
		const snapshot = res.snapshot ?? job;
		if (res.completed) {
			this.forget(job.id);
			return { completed: true, job: snapshot, output: res.tail };
		}
		if (signal?.aborted) {

			await this.registry.stopAndWait(job.id, 2000).catch(() => undefined);
			this.forget(job.id);
			return { completed: false, aborted: true, job: snapshot, output: res.tail };
		}
		this.registry.promote(job.id);
		return { completed: false, job: snapshot, output: res.tail };
	}

	kill(id: string): boolean {
		return this.owned(id) ? this.registry.stop(id) : false;
	}

	forget(id: string): boolean {
		return this.owned(id) ? this.registry.forget(id) : false;
	}

	pruneTerminalOlderThan(olderThanMs: number, opts: { now?: number } = {}): string[] {
		return this.registry.pruneTerminalOlderThan(olderThanMs, {
			...opts,
			include: (task) => this.visible(task),
		});
	}

	async killAndWait(id: string, timeoutMs?: number): Promise<{ ok: boolean; exited: boolean; timedOut: boolean }> {
		if (!this.owned(id)) return { ok: false, exited: true, timedOut: false };
		return await this.registry.stopAndWait(id, timeoutMs);
	}

	killAll(): string[] {
		return this.list()
			.map((job) => job.id)
			.filter((id) => this.registry.stop(id));
	}

	dispose(): void {}
}

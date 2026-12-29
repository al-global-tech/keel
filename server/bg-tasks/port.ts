import { JOB_TASK_PREFIX, type BgTaskSnapshot } from "./types.js";

export interface BackgroundJobsPort {
	start(spec: JobRegistrySpec): BgTaskSnapshot;
	list(): BgTaskSnapshot[];

	listAll(): BgTaskSnapshot[];
	get(id: string): BgTaskSnapshot | undefined;
	tail(id: string, lines?: number): string;

	readNew(id: string, opts?: { advance?: boolean; consumer?: string }): string;
	writeInput?(id: string, input: string): { ok: boolean; error?: string };
	awaitFirstOutput(id: string, ms?: number): Promise<string>;
	awaitCompletionOrTimeout(
		id: string,
		waitMs: number,
		signal?: AbortSignal,
	): Promise<{ completed: boolean; snapshot?: BgTaskSnapshot; tail: string }>;

	runJobWithWait(
		spec: JobRegistrySpec,
		waitMs: number,
		signal?: AbortSignal,
	): Promise<{ completed: boolean; job: BgTaskSnapshot; output: string; aborted?: boolean }>;
	kill(id: string): boolean;

	forget(id: string): boolean;

	pruneTerminalOlderThan?(olderThanMs: number, opts?: { now?: number }): string[];
	killAndWait(id: string, timeoutMs?: number): Promise<{ ok: boolean; exited: boolean; timedOut: boolean }>;
	killAll(): string[];
	dispose(): void | Promise<void>;
}

export interface JobRegistrySpec {
	command: string;
	cwd: string;
	label?: string;
	timeoutSec?: number;
	idleTimeoutSec?: number;
	notificationTimeoutSec?: number;
	origin?: string;

	foreground?: boolean;
}

export { JOB_TASK_PREFIX };

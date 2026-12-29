export interface BackgroundJobInfo {
	id: string;
	pid: number;
	command: string;
	label: string;
	cwd: string;
	origin?: string;
	since: number;
	logPath: string;
	state: "running" | "exited";
	exitCode: number | null;
	reason?: string;
	head?: string;
}

export interface BackgroundJobStartSpec {
	command: string;
	cwd: string;
	label?: string;
	timeoutSec?: number;
	notificationTimeoutSec?: number;
	origin?: string;
}

export interface BackgroundJobWaitResult {
	completed: boolean;
	job: BackgroundJobInfo;
	output: string;

	aborted?: boolean;
}

export interface BackgroundToolPort {

	listJobs?(): BackgroundJobInfo[];

	getJobStatus?(
		id: string,
		tailLines?: number,

		opts?: { incremental?: boolean; consumer?: string },
	): { ok: boolean; job?: BackgroundJobInfo; tail?: string; incremental?: boolean; error?: string };

	sendJobInput?(id: string, input: string): { ok: boolean; error?: string };

	killJob?(id: string): Promise<{ ok: boolean; timedOut?: boolean }>;
}

export interface BackgroundPort extends BackgroundToolPort {

	refreshBgTasks(): void;

	listBgServers(): Promise<void>;

	killBackgroundServer(taskId?: string): Promise<boolean>;

	killAllBackgroundServers(): Promise<string[]>;

	startBgScript(script: string, cwd?: string): void;

	restartBgJob(taskId: string): void;

	cleanBackgroundLeftovers(minutesOverride?: number): Promise<string[]>;

	startJob?(spec: BackgroundJobStartSpec): Promise<BackgroundJobInfo>;

	runJobWithWait?(
		spec: BackgroundJobStartSpec & { waitMs: number; signal?: AbortSignal },
	): Promise<BackgroundJobWaitResult>;
}

export interface BashAbortHandle {
	readonly signal: AbortSignal;

	release(): void;
}

export interface BashAbortRegistry {
	register(conversationId: string | undefined): BashAbortHandle | undefined;
}

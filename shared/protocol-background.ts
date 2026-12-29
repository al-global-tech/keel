export type BgJobStatus = "running" | "completed" | "failed" | "killed";

export const JOB_TASK_PREFIX = "job:";

export const BG_TASK_NOTIFICATION_TYPE = "background-task-notification";

export interface BgServer {
	pid?: number;
	taskId?: string;
	plugin?: string;
	since: number;
	name?: string;
	command?: string;

	status?: string;

	kind?: "plugin" | "job";

	origin?: string;

	logPath?: string;

	endedAt?: number;

	exitCode?: number | null;

	error?: string;
}

export interface BgJobRow extends BgServer {
	kind: "job";
	taskId: string;
	status: BgJobStatus;

	id: string;
}

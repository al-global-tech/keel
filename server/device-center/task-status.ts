export const TASK_STATUSES = ["queued", "waiting", "running", "completed", "failed", "interrupted"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const REPORTABLE_TASK_STATUSES = ["running", "completed", "failed", "interrupted"] as const;

export const TERMINAL_TASK_STATUSES = ["completed", "failed", "interrupted"] as const;

export function isTaskStatus(value: unknown): value is TaskStatus {
	return typeof value === "string" && (TASK_STATUSES as readonly string[]).includes(value);
}

export function isReportableTaskStatus(value: unknown): value is (typeof REPORTABLE_TASK_STATUSES)[number] {
	return typeof value === "string" && (REPORTABLE_TASK_STATUSES as readonly string[]).includes(value);
}

export function isTerminalStatus(status: TaskStatus): boolean {
	return (TERMINAL_TASK_STATUSES as readonly string[]).includes(status);
}

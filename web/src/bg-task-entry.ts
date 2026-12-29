import type { BgTaskStatus } from "./bg-task-list";

export interface BgTaskEntry {

	id: string;

	taskId?: string;

	name: string;
	status: BgTaskStatus;

	outputPath: string;
	command?: string;
	exitCode?: number;
	error?: string;

	pid?: number;

	summary?: string;

	guidance?: string;
	startedAt?: number;
	endedAt?: number;
}

export function isTerminalBgStatus(status: BgTaskStatus): boolean {
	return status !== "running";
}

export type BgTaskStatusKey =
	"bgTaskStatusRunning" | "bgTaskStatusCompleted" | "bgTaskStatusFailed" | "bgTaskStatusKilled";

export function bgTaskStatusKey(status: BgTaskStatus): BgTaskStatusKey {
	switch (status) {
		case "running":
			return "bgTaskStatusRunning";
		case "completed":
			return "bgTaskStatusCompleted";
		case "failed":
			return "bgTaskStatusFailed";
		case "killed":
			return "bgTaskStatusKilled";
	}
}

export function bgTaskStatusDotClass(status: BgTaskStatus): string {
	switch (status) {
		case "running":
			return "bgc-dot run";
		case "completed":
			return "bgc-dot ok";
		case "failed":
			return "bgc-dot err";
		case "killed":
			return "bgc-dot stop";
	}
}

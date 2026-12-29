import type { BgJobReason } from "../core/runtime/bg-job-row.js";
import type { BgJobStatus } from "../../shared/protocol.js";

export type BgTaskStatus = BgJobStatus;

export type BgTaskReason = BgJobReason;

export { JOB_TASK_PREFIX } from "../../shared/protocol.js";

export function isTerminalStatus(status: BgTaskStatus): boolean {
	return status !== "running";
}

export function normalizeReason(raw: unknown): BgTaskReason | undefined {
	if (typeof raw !== "string") return undefined;
	switch (raw.trim().toLowerCase()) {
		case "exit":
			return "exit";
		case "timeout":
			return "timeout";
		case "idle":
			return "idle";
		case "killed":
			return "killed";
		case "spawn-error":
			return "spawn-error";
		default:
			return undefined;
	}
}

export function normalizeStatus(raw: unknown): BgTaskStatus | null {
	if (typeof raw !== "string") return null;
	switch (raw.trim().toLowerCase()) {
		case "running":
			return "running";
		case "completed":
		case "done":
			return "completed";
		case "failed":
		case "error":
			return "failed";
		case "killed":
		case "stopped":
			return "killed";
		default:
			return null;
	}
}

export interface BgTaskSpec {

	command: string;
	cwd: string;

	name?: string;

	timeoutSec?: number;

	idleTimeoutSec?: number;

	progressNotifySec?: number;

	foreground?: boolean;

	origin?: string;

	clientId?: string;
}

export interface BgTaskSnapshot {
	id: string;
	name: string;
	command: string;
	status: BgTaskStatus;
	cwd: string;

	outputPath: string;

	metadataPath: string;
	startTime: number;
	endTime?: number;
	exitCode?: number | null;
	signal?: string | null;
	pid?: number;
	origin?: string;

	clientId?: string;

	error?: string;

	foreground?: boolean;

	notified: boolean;
	bytesWritten: number;
	timeoutSec: number;

	notificationTimeoutSec?: number;

	reason?: BgTaskReason;
}

export interface BgTaskRegistryOptions {

	dir: () => string;

	onChange?: () => void;

	onTerminal?: (task: BgTaskSnapshot, tail: string) => void;

	onProgress?: (task: BgTaskSnapshot, tail: string) => void;

	maxRetained?: number;
	now?: () => number;
}

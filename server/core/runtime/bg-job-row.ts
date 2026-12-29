import type { BgJobRow, BgJobStatus } from "../../../shared/protocol.js";
import { JOB_TASK_PREFIX } from "../../../shared/protocol.js";

export type BgJobReason = "exit" | "timeout" | "idle" | "killed" | "spawn-error";

export interface BgJobRowInput {
	id: string;
	command: string;

	status?: BgJobStatus;

	state?: "running" | "exited";

	name?: string;
	label?: string;
	cwd?: string;
	origin?: string;
	clientId?: string;
	pid?: number;

	startTime?: number;
	since?: number;

	outputPath?: string;
	logPath?: string;
	exitCode?: number | null;

	endTime?: number;
	endedAt?: number;

	reason?: string;
	error?: string;
}

export function bgJobStatusOf(input: BgJobRowInput): BgJobStatus {
	if (input.status) return input.status;
	if (input.state !== "exited") return "running";
	if (input.reason === "killed") return "killed";
	if (input.reason === "timeout" || input.reason === "idle" || input.reason === "spawn-error") return "failed";
	return input.exitCode === 0 ? "completed" : "failed";
}

export function bgJobRow(input: BgJobRowInput): BgJobRow {
	const startedAt = input.startTime ?? input.since ?? 0;
	const endedAt = input.endTime ?? input.endedAt;
	const logPath = input.logPath ?? input.outputPath ?? "";
	return {
		kind: "job",
		taskId: `${JOB_TASK_PREFIX}${input.id}`,
		id: input.id,
		...(typeof input.pid === "number" && input.pid > 0 ? { pid: input.pid } : {}),
		since: startedAt,
		name: input.name || input.label || input.command,
		command: input.command,
		status: bgJobStatusOf(input),
		...(input.origin ? { origin: input.origin } : {}),
		...(logPath ? { logPath } : {}),
		...(typeof endedAt === "number" && endedAt > 0 ? { endedAt } : {}),
		...(typeof input.exitCode === "number" ? { exitCode: input.exitCode } : {}),
		...(input.error ? { error: input.error } : {}),
	};
}

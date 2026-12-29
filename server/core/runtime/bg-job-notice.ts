import { bgJobRow, bgJobStatusOf, type BgJobRowInput } from "./bg-job-row.js";
import { BG_TASK_NOTIFICATION_TYPE, type BgJobRow } from "../../../shared/protocol-background.js";

export interface BgJobNotice {

	customType: string;

	text: string;

	details: { job: BgJobRow };

	triggerTurn?: boolean;
}

function exitStatusText(job: BgJobRowInput): string {
	const code = job.exitCode ?? "null";
	if (job.reason === "timeout") return `timed out (exit=${code})`;
	if (job.reason === "idle") return `idle timeout (exit=${code})`;
	if (job.reason === "killed") return `killed (exit=${code})`;
	if (job.reason === "spawn-error") return `failed to start (exit=${code})`;
	return `exited with code ${code}`;
}

export interface JobExitNoticeOptions {

	triggerTurn?: boolean;
}

export function jobExitNoticeForWakeMode(job: BgJobRowInput, tail: string | undefined, mode?: string): BgJobNotice {
	return jobExitNotice(
		job,
		tail,
		mode === "never" ? { triggerTurn: false } : mode === "batch" ? { triggerTurn: true } : {},
	);
}

export function jobExitNotice(job: BgJobRowInput, tail?: string, options: JobExitNoticeOptions = {}): BgJobNotice {
	const head = `[Background job ${job.id} ${exitStatusText(job)}]\nCommand: ${job.command}\nLog: ${job.logPath ?? job.outputPath ?? ""}`;
	const body = tail?.trim() ? `\nLast output:\n${tail.trim()}` : "";
	const triggerTurn = options.triggerTurn ?? bgJobStatusOf(job) === "failed";
	return {
		customType: BG_TASK_NOTIFICATION_TYPE,
		text: `${head}${body}`,
		details: { job: bgJobRow(job) },

		...(triggerTurn ? { triggerTurn: true } : options.triggerTurn === false ? { triggerTurn: false } : {}),
	};
}

export function jobStartNotice(job: BgJobRowInput): BgJobNotice {
	return {
		customType: BG_TASK_NOTIFICATION_TYPE,
		text: `[Background job ${job.id} started]\nCommand: ${job.command}\nLog: ${job.logPath ?? job.outputPath ?? ""}`,
		details: { job: bgJobRow(job) },
	};
}

export function jobProgressNotice(job: BgJobRowInput, elapsedSec: number, tail?: string): BgJobNotice {
	const head = `[Background job ${job.id} still running after ${Math.max(1, Math.round(elapsedSec))}s]\nCommand: ${job.command}\nLog: ${job.logPath ?? job.outputPath ?? ""}`;
	const body = tail?.trim() ? `\nRecent output:\n${tail.trim()}` : "";
	return {
		customType: BG_TASK_NOTIFICATION_TYPE,
		text: `${head}${body}`,
		details: { job: bgJobRow(job) },
	};
}

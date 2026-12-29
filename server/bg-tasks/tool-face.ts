import { JOB_TASK_PREFIX } from "./types.js";
import type { BackgroundJobInfo } from "../core/runtime/contracts/background.js";
import { toJobInfo } from "./client.js";
import type { BackgroundJobsPort } from "./port.js";

export function cleanJobId(id: string): string {
	const raw = String(id ?? "").trim();
	return raw.startsWith(JOB_TASK_PREFIX) ? raw.slice(JOB_TASK_PREFIX.length) : raw;
}

export interface JobStatusResult {
	ok: boolean;
	job?: BackgroundJobInfo;
	tail?: string;
	incremental?: boolean;
	error?: string;
}

export interface JobKillResult {
	ok: boolean;
	timedOut?: boolean;
}

export interface BackgroundToolFace {
	listJobs(): BackgroundJobInfo[];
	getJobStatus(id: string, tailLines?: number, opts?: { incremental?: boolean; consumer?: string }): JobStatusResult;
	sendJobInput(id: string, input: string): { ok: boolean; error?: string };
	killJob(id: string): Promise<JobKillResult>;
}

export function backgroundToolFace(view: BackgroundJobsPort): BackgroundToolFace {
	return {
		listJobs: () => view.list().map(toJobInfo),

		getJobStatus(id, tailLines = 40, opts = {}) {
			const jobId = cleanJobId(id);
			const job = view.get(jobId);

			if (!job) return { ok: false, error: `Job "${id}" not found or already exited` };
			const incremental = opts.incremental === true;
			const tail = incremental
				? view.readNew(jobId, { advance: true, ...(opts.consumer ? { consumer: opts.consumer } : {}) })
				: view.tail(jobId, tailLines);
			return { ok: true, job: toJobInfo(job), tail, incremental };
		},

		sendJobInput: (id, input) =>
			view.writeInput?.(cleanJobId(id), input) ?? { ok: false, error: "stdin is not supported" },

		async killJob(id) {
			const result = await view.killAndWait(cleanJobId(id));
			return { ok: result.ok, timedOut: result.timedOut };
		},
	};
}

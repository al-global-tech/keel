import type { BackgroundPort } from "./core/runtime/contracts/background.js";
import { createBackgroundPanel } from "./background-panel.js";
import type { BackgroundPanelTasks } from "./background-task-service.js";
import { JOB_TASK_PREFIX, backgroundToolFace, toJobInfo, type BackgroundJobsPort } from "./bg-tasks/index.js";
import type { BgServer, ServerMessage } from "../shared/protocol.js";

export interface CoreBackgroundSinks {

	clientId: string;

	tasks: BackgroundTaskActions;

	getClientId?: () => string;

	emit(msg: ServerMessage): void;
	flushSnapshot(): void;

	isDisposed(): boolean;

	getCwd(): string;

	activeConversationId(): string;

	cleanupMinutes(): number;

	pluginTasks?(): BgServer[];

	stopBgTask?(taskId: string): boolean;
}

export interface BackgroundTaskActions extends BackgroundPanelTasks {
	registryFor(clientId: string, getClientId?: () => string): BackgroundJobsPort;
	startScript(clientId: string, script: string, cwd?: string): void;
	restartJob(clientId: string, taskId: string): void;
	killJob(clientId: string, taskId: string): Promise<boolean>;
}

const KILL_ROW_REPUSH_MS = 2000;

export function createCoreBackground(options: CoreBackgroundSinks): BackgroundPort & {
	dispose(): void;
} {
	const { clientId, tasks } = options;
	const notice = (level: "info" | "warning" | "error", text: string, textEn?: string): void => {
		options.emit({ type: "notice", level, text, ...(textEn ? { textEn } : {}) });
	};

	const jobs = tasks.registryFor(clientId, options.getClientId);

	const toolFace = backgroundToolFace(jobs);
	const panel = createBackgroundPanel({
		clientId,
		tasks,
		emit: (msg) => options.emit(msg),
		flushSnapshot: () => options.flushSnapshot(),
		isDisposed: () => options.isDisposed(),
		cleanupMinutes: () => options.cleanupMinutes(),
		...(options.pluginTasks ? { pluginTasks: () => options.pluginTasks?.() ?? [] } : {}),
	});

	return {
		refreshBgTasks: () => panel.push(),

		async listBgServers(): Promise<void> {
			panel.push();
		},

		async killBackgroundServer(taskId?: string): Promise<boolean> {

			if (taskId?.startsWith(JOB_TASK_PREFIX)) {
				const ok = await tasks.killJob(clientId, taskId);
				panel.push();
				options.flushSnapshot();
				const timer = setTimeout(() => {
					if (options.isDisposed()) return;
					panel.push();
					options.flushSnapshot();
				}, KILL_ROW_REPUSH_MS);
				timer.unref?.();
				return ok;
			}
			if (taskId) {
				const ok = options.stopBgTask?.(taskId) ?? false;
				if (!ok) {
					notice(
						"info",
						`后台任务「${taskId}」不存在或已结束`,
						`Background task "${taskId}" does not exist or has ended`,
					);
				}
				panel.push();
				options.flushSnapshot();
				return ok;
			}
			return false;
		},

		killAllBackgroundServers: () => panel.killAll(),

		startBgScript: (script: string, cwd?: string) => tasks.startScript(clientId, script, cwd),

		restartBgJob: (taskId: string) => tasks.restartJob(clientId, taskId),

		cleanBackgroundLeftovers: (minutesOverride?: number) => panel.clean(minutesOverride),

		async startJob(spec) {
			const job = jobs.start(spec);
			const head = await jobs.awaitFirstOutput(job.id);

			return { ...toJobInfo(jobs.get(job.id) ?? job), head };
		},

		async runJobWithWait({ waitMs, signal, ...spec }) {

			const res = await jobs.runJobWithWait(spec, waitMs, signal);
			return { ...res, job: toJobInfo(res.job) };
		},

		listJobs: () => toolFace.listJobs(),

		getJobStatus: (id, tailLines, opts) => toolFace.getJobStatus(id, tailLines, opts),

		sendJobInput: (id, input) => toolFace.sendJobInput(id, input),

		killJob: (id) => toolFace.killJob(id),

		dispose(): void {

			panel.stop();
		},
	};
}

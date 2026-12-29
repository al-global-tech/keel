import type { DispatchSession } from "./engine-service.js";
import { bgJobRow, bgJobStatusOf } from "./core/runtime/bg-job-row.js";
import type { BgTaskWakeMode } from "./core/runtime/settings-schema.js";
import { jobExitNotice, jobProgressNotice, jobStartNotice, type BgJobNotice } from "./core/runtime/bg-job-notice.js";
import { ClientJobs, JOB_TASK_PREFIX, backgroundTaskHost, type BgTaskSnapshot } from "./bg-tasks/index.js";
import { buildProjectScriptsFrame, resolveProjectScripts } from "./project-scripts.js";
import type { BgJobRow, ClientMessage, ServerMessage } from "../shared/protocol.js";

export function backgroundJobRow(job: BgTaskSnapshot): BgJobRow {
	return bgJobRow(job);
}

const SCRIPT_NAME_OK = /^[A-Za-z0-9 _.:-]+$/;
const SCRIPT_NAME_MAX = 80;

export interface BackgroundPanelTasks {
	rows(clientId: string): BgJobRow[];
	killAllJobs(clientId: string): string[];
	pruneFinishedJobs(clientId: string, thresholdMs: number): string[];
}

export const EMPTY_PANEL_TASKS: BackgroundPanelTasks = {
	rows: () => [],
	killAllJobs: () => [],
	pruneFinishedJobs: () => [],
};

export function shouldWakeForJobExit(mode: BgTaskWakeMode | undefined, job: BgTaskSnapshot): boolean {
	if (mode === "never") return false;
	if (mode === "batch") return true;
	return bgJobStatusOf(job) === "failed";
}

export class BackgroundTaskService implements BackgroundPanelTasks {
	private readonly views = new Map<string, ClientJobs>();

	private readonly rebinds = new Map<string, string>();

	constructor(
		private readonly options: {
			dataDir: string;
			getSession(clientId: string): DispatchSession | undefined;

			getWakeMode?(clientId: string): BgTaskWakeMode | undefined;
		},
	) {}

	rebindClient(oldId: string, newId: string): void {
		if (!oldId || !newId || oldId === newId) return;
		this.rebinds.set(oldId, newId);
		const oldView = this.views.get(oldId);
		if (oldView) {
			this.views.delete(oldId);
			if (!this.views.has(newId)) this.views.set(newId, oldView);
		}
	}

	private resolveClientId(clientId: string): string {
		let cur = clientId;
		const seen = new Set<string>();
		while (cur && !seen.has(cur)) {
			seen.add(cur);
			const next = this.rebinds.get(cur);
			if (!next) break;
			cur = next;
		}
		return cur;
	}

	transientView(clientId: string): ClientJobs {
		const resolved = this.resolveClientId(clientId);
		return new ClientJobs(backgroundTaskHost(this.options.dataDir), resolved, (id) => this.resolveClientId(id));
	}

	registryFor(clientId: string, getClientId?: () => string): ClientJobs {
		const resolved = this.resolveClientId(clientId);
		const existing = this.views.get(resolved);
		if (existing) return existing;
		const registry = backgroundTaskHost(this.options.dataDir, {
			onChange: () => this.refreshAll(),

			onTerminal: (task, tail) => {
				if (task.clientId) this.notifyExit(task.clientId, task, tail);
			},
			onProgress: (task, tail) => {
				if (task.clientId) this.notifyProgress(task.clientId, task, tail);
			},
		});

		const view = new ClientJobs(registry, getClientId ?? resolved, (id) => this.resolveClientId(id));
		this.views.set(resolved, view);
		return view;
	}

	private refreshAll(): void {
		for (const clientId of this.views.keys()) this.refresh(clientId);
	}

	rows(clientId: string): BgJobRow[] {
		return this.registryFor(clientId)
			.listAll()
			.map((job) => backgroundJobRow(job));
	}

	killAllJobs(clientId: string): string[] {
		return this.registryFor(clientId).killAll();
	}

	pruneFinishedJobs(clientId: string, thresholdMs: number): string[] {
		const removed = this.registryFor(clientId).pruneTerminalOlderThan(thresholdMs);
		if (removed.length > 0) this.refresh(clientId);
		return removed;
	}

	listProjectScripts(clientId: string, cwd: string | undefined, send: (msg: ServerMessage) => void): void {
		const session = this.options.getSession(clientId);
		const base = (typeof cwd === "string" && cwd.trim()) || session?.cwd || this.options.dataDir;
		try {
			send(buildProjectScriptsFrame(base));
		} catch (error) {
			send({
				type: "project_scripts",
				cwd: base,
				scripts: {},
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	startScript(clientId: string, script: string, cwd?: string): void {
		const name = String(script ?? "").trim();
		if (!SCRIPT_NAME_OK.test(name) || name.length > SCRIPT_NAME_MAX) {
			this.notice(clientId, "warning", `启动脚本名不合法：「${name}」`, `Invalid script name: "${name}"`);
			return;
		}
		const session = this.options.getSession(clientId);
		const dir = (typeof cwd === "string" && cwd.trim()) || session?.cwd || this.options.dataDir;
		const found = resolveProjectScripts(dir);
		if (!found.scripts[name]) {
			this.notice(
				clientId,
				"warning",
				`package.json 里没有脚本「${name}」`,
				`package.json has no script named "${name}"`,
			);
			return;
		}
		try {
			const job = this.registryFor(clientId).start({
				command: `npm run ${name}`,
				cwd: found.cwd,
				label: name,
				origin: session?.activeConversationId?.(),
			});

			this.noteTranscript(job, jobStartNotice(job));
		} catch (error) {
			this.notice(
				clientId,
				"warning",
				`启动失败：${(error as Error).message}`,
				`Failed to start: ${(error as Error).message}`,
			);
		}
		this.refresh(clientId);
	}

	restartJob(clientId: string, taskId: string): void {
		const id = String(taskId ?? "");
		if (!id.startsWith(JOB_TASK_PREFIX)) return;
		const jobs = this.registryFor(clientId);
		const snapshot = jobs.get(id.slice(JOB_TASK_PREFIX.length));
		if (!snapshot) {
			this.notice(
				clientId,
				"info",
				`后台任务「${id}」不存在或已结束`,
				`Background job "${id}" does not exist or has ended`,
			);
			return;
		}
		void (async () => {
			try {
				if (snapshot.status === "running") await jobs.killAndWait(snapshot.id);
				const restarted = jobs.start({
					command: snapshot.command,
					cwd: snapshot.cwd,
					label: snapshot.name,
					...(snapshot.timeoutSec ? { timeoutSec: snapshot.timeoutSec } : {}),
					...(snapshot.notificationTimeoutSec ? { notificationTimeoutSec: snapshot.notificationTimeoutSec } : {}),
					origin: snapshot.origin ?? this.options.getSession(clientId)?.activeConversationId?.(),
				});
				this.noteTranscript(restarted, jobStartNotice(restarted));
			} catch (error) {
				this.notice(
					clientId,
					"warning",
					`重启失败：${(error as Error).message}`,
					`Failed to restart: ${(error as Error).message}`,
				);
			}
			this.refresh(clientId);
		})();
	}

	forgetJob(clientId: string, taskId: string): void {
		const id = String(taskId ?? "");
		if (!id.startsWith(JOB_TASK_PREFIX)) return;
		const jobs = this.registryFor(clientId);
		if (!jobs.forget(id.slice(JOB_TASK_PREFIX.length))) {
			this.notice(
				clientId,
				"info",
				`后台任务「${id}」还在运行或已不存在`,
				`Background job "${id}" is still running or missing`,
			);
		}
		this.refresh(clientId);
	}

	async killJob(clientId: string, taskId: string): Promise<boolean> {
		const raw = String(taskId ?? "");

		if (!raw.startsWith(JOB_TASK_PREFIX)) {
			this.notice(
				clientId,
				"info",
				`后台任务「${raw}」标识无效（缺少 ${JOB_TASK_PREFIX} 前缀）`,
				`Invalid background job id "${raw}" (missing ${JOB_TASK_PREFIX} prefix)`,
			);
			return false;
		}
		const id = raw.slice(JOB_TASK_PREFIX.length);
		const jobs = this.registryFor(clientId);
		const result = await jobs.killAndWait(id);
		if (!result.ok) {
			this.notice(
				clientId,
				"info",
				`后台任务「${taskId}」不存在或已结束`,
				`Background job "${taskId}" does not exist or has ended`,
			);
			await this.noteMissingOrEndedJob(clientId, jobs, id);
		}
		if (result.timedOut) {
			this.notice(
				clientId,
				"warning",
				`后台任务「${taskId}」停止超时，已强制从列表移除；若进程仍在请手动 kill`,
				`Background job "${taskId}" stop timed out, force-removed; kill manually if it is still alive`,
			);
		}
		this.refresh(clientId);
		return result.ok;
	}

	private async noteMissingOrEndedJob(clientId: string, jobs: ClientJobs, id: string): Promise<void> {
		const session = this.options.getSession(clientId);
		if (!session?.noteStructured) return;
		const snapshot = jobs.get(id);
		const origin = snapshot?.origin ?? session.activeConversationId?.();
		if (!origin) return;
		const notice: BgJobNotice = {
			...(snapshot
				? jobExitNotice({ ...snapshot, origin }, jobs.tail(id, 40) || undefined)
				: jobExitNotice({
						id,
						command: id,
						origin,
						status: "killed",
						reason: "killed",
						endTime: Date.now(),
						error: "Background job does not exist or has ended",
					})),

			triggerTurn: false,
		};
		try {
			await session.noteStructured(origin, notice);
		} catch {}
	}

	disposeAll(): void {

		this.views.clear();
	}

	private refresh(clientId: string): void {
		const targetId = this.resolveClientId(clientId);
		try {
			void this.options
				.getSession(targetId)
				?.listBgServers()
				?.catch(() => {});
		} catch {}
	}

	private notice(clientId: string, level: "info" | "warning" | "error", text: string, textEn: string): void {
		this.options.getSession(this.resolveClientId(clientId))?.emitNotice(level, text, textEn);
	}

	private notifyExit(clientId: string, job: BgTaskSnapshot, tail?: string): void {
		const targetId = this.resolveClientId(clientId);
		const reason = job.reason ?? "exit";
		this.notice(
			targetId,
			reason === "spawn-error" ? "error" : "info",
			`后台任务 ${job.id} 已结束（${reason}，退出码 ${job.exitCode ?? "null"}）：${job.command}`,
			`Background job ${job.id} finished (${reason}, exit=${job.exitCode ?? "null"}): ${job.command}`,
		);
		const mode = this.options.getWakeMode?.(targetId) ?? "failures";
		this.noteTranscript(job, jobExitNotice(job, tail, { triggerTurn: shouldWakeForJobExit(mode, job) }));
	}

	private notifyProgress(clientId: string, job: BgTaskSnapshot, tail?: string): void {
		const targetId = this.resolveClientId(clientId);
		const elapsed = Math.max(1, Math.round((Date.now() - job.startTime) / 1000));
		this.notice(
			targetId,
			"info",
			`后台任务 ${job.id} 已运行 ${elapsed} 秒：${job.command}`,
			`Background job ${job.id} has been running for ${elapsed}s: ${job.command}`,
		);
		this.noteTranscript(job, jobProgressNotice(job, elapsed, tail));
	}

	private noteTranscript(job: BgTaskSnapshot, notice: BgJobNotice): void {
		const origin = job.origin;
		if (!origin) return;
		const targetId = this.resolveClientId(job.clientId ?? "");
		const session = this.options.getSession(targetId);
		if (!session?.noteStructured) return;
		try {
			void session.noteStructured(origin, notice).catch((err) => {
				console.error("[bg-tasks] noteStructured failed:", err);
			});
		} catch (err) {
			console.error("[bg-tasks] noteStructured threw:", err);
		}
	}
}

export function handleHostBackgroundTaskMessage(
	msg: ClientMessage,
	clientId: string,
	send: (msg: ServerMessage) => void,
	service: BackgroundTaskService,
): boolean {
	switch (msg.type) {
		case "project_scripts":
			service.listProjectScripts(clientId, msg.cwd, send);
			return true;
		case "start_bg_script":
			service.startScript(clientId, msg.script, msg.cwd);
			return true;
		case "restart_bg_job":
			service.restartJob(clientId, msg.taskId);
			return true;
		case "forget_bg_job":
			service.forgetJob(clientId, msg.taskId);
			return true;
		case "kill_background_server":
			if (msg.taskId?.startsWith(JOB_TASK_PREFIX)) {
				void service.killJob(clientId, msg.taskId);
				return true;
			}
			return false;
		default:
			return false;
	}
}

import type { DeviceTaskEventFrame, DeviceTaskProgress, DeviceTaskToolLifecycleFrame } from "../../shared/protocol.js";
import type { DeviceTaskCallbacks, DeviceExecutorTask } from "./executor.js";
import type { HubTaskEvent } from "./hub.js";
import { reportUploadMetadata } from "./report-metadata.js";
import { uploadTaskReport } from "./report-upload.js";
import { projectTaskActivity } from "./task-progress.js";
import { deviceTaskFailure } from "./task-error.js";
import type { TaskReportOutbox } from "./task-report-outbox.js";
import type { TaskRecoveryManager } from "./task-recovery.js";

export interface LocalTaskHub {
	acceptTaskEvent(deviceId: string, event: HubTaskEvent): Promise<unknown>;
	acceptTaskProgress(deviceId: string, event: DeviceTaskProgress): unknown;
	acceptTaskToolLifecycle(deviceId: string, frame: DeviceTaskToolLifecycleFrame): Promise<void>;
	acceptInteractions(deviceId: string, event: unknown): void;
	acceptTaskPlanReady(deviceId: string, frame: unknown): Promise<boolean>;
	renewTaskLease(deviceId: string, renew: import("../../shared/protocol.js").DeviceTaskLeaseRenew): Promise<unknown>;
}

export interface LocalTaskRuntime {
	onTask(
		task: DeviceExecutorTask & { roomId: string },
		signal?: AbortSignal,
		callbacks?: DeviceTaskCallbacks,
	): Promise<string>;
	recovery?: Pick<TaskRecoveryManager, "recordActivity">;
	reportOutbox?: TaskReportOutbox;
	cancelScheduledTask(taskId: string, attemptId?: string): boolean;
	steerTask(taskId: string, text: string, attemptId?: string): boolean | Promise<boolean>;
	answerTaskInteraction(taskId: string, attemptId: string, answer: unknown): boolean;
}

export function isLocalTaskRuntime(value: unknown): value is LocalTaskRuntime {
	const runtime = value as Partial<LocalTaskRuntime> | undefined;
	return (
		!!runtime &&
		typeof runtime.onTask === "function" &&
		typeof runtime.cancelScheduledTask === "function" &&
		typeof runtime.steerTask === "function" &&
		typeof runtime.answerTaskInteraction === "function"
	);
}

export interface LocalTaskBridgeOptions {
	deviceId: string;

	hubUrl: string;
	credential: string;
	hub: LocalTaskHub;
	runtime: LocalTaskRuntime;

	progressIntervalMs?: number;

	renewIntervalMs?: number;
}

export interface LocalTaskBridge {
	deviceId: string;

	onTask(deviceId: string, task: DeviceExecutorTask & { roomId: string }): Promise<boolean>;
	cancelTask(deviceId: string, taskId: string, attemptId: string): Promise<{ stopped: boolean }>;
	steerTask(deviceId: string, taskId: string, attemptId: string, text: string): Promise<{ steered: boolean }>;
	answerInteraction(
		deviceId: string,
		answer: import("../../shared/protocol.js").DeviceTaskInteractionAnswer,
	): Promise<boolean>;

	owns(deviceId: string): boolean;

	inFlight(): number;

	close(): void;
}

const DEFAULT_PROGRESS_INTERVAL_MS = 250;
const DEFAULT_RENEW_INTERVAL_MS = 15_000;

type Lease = {
	taskId: string;
	attemptId: string;
	botId: string;
	leaseToken: string;
	leaseGeneration: number;

	dirty: boolean;
	activitySequence: number;
};

export function createLocalTaskBridge(options: LocalTaskBridgeOptions): LocalTaskBridge {
	const { hub, runtime, deviceId } = options;
	const progressIntervalMs = options.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS;
	const renewIntervalMs = options.renewIntervalMs ?? DEFAULT_RENEW_INTERVAL_MS;
	const owns = (target: string) => target === deviceId;
	const leases = new Map<string, Lease>();
	let renewTimer: NodeJS.Timeout | undefined;

	const leaseKey = (taskId: string, attemptId: string) => `${taskId}:${attemptId}`;

	function startRenewTimer() {
		if (renewTimer) return;
		renewTimer = setInterval(() => {
			for (const lease of leases.values()) {
				const hasActivity = lease.dirty;
				if (hasActivity) {
					lease.dirty = false;
					lease.activitySequence++;
				}
				void Promise.resolve(
					hub.renewTaskLease(deviceId, {
						taskId: lease.taskId,
						attemptId: lease.attemptId,
						botId: lease.botId,
						leaseToken: lease.leaseToken,
						leaseGeneration: lease.leaseGeneration,
						activitySequence: lease.activitySequence,
						hasActivity,
					}),
				).catch(() => undefined);
			}
		}, renewIntervalMs);
		renewTimer.unref?.();
	}

	function markActivity(task: DeviceExecutorTask & { roomId: string }) {
		runtime.recovery?.recordActivity?.(task.id, task.attemptId);
		const lease = leases.get(leaseKey(task.id, task.attemptId));
		if (lease) lease.dirty = true;
	}

	async function settle(
		task: DeviceExecutorTask & { roomId: string },
		status: "completed" | "failed",
		report: string | undefined,
	): Promise<void> {
		leases.delete(leaseKey(task.id, task.attemptId));
		const entry = runtime.reportOutbox?.get(task) ?? (await runtime.reportOutbox?.markMissing(task));
		if (entry) await uploadReport(entry).catch(() => undefined);
		const metadata = entry ? reportUploadMetadata(entry) : undefined;
		const event: HubTaskEvent = {
			type: "task_event",
			taskId: task.id,
			botId: task.botId,
			attemptId: task.attemptId,
			leaseToken: task.leaseToken,
			leaseGeneration: task.leaseGeneration,
			status,
			...(report ? { report } : {}),
			...(metadata ? { reportMetadata: metadata } : {}),
		} as HubTaskEvent;
		await Promise.resolve(hub.acceptTaskEvent(deviceId, event)).catch((error: unknown) => {
			console.warn(
				`[LocalTaskBridge] 终态写回失败 task=${task.id} status=${status}:`,
				error instanceof Error ? error.message : error,
			);
		});
	}

	function uploadReport(entry: NonNullable<ReturnType<NonNullable<TaskReportOutbox["get"]>>>): Promise<void> {
		const outbox = runtime.reportOutbox;
		if (!outbox || !entry.uploadPending || entry.rejected) return Promise.resolve();
		return Promise.resolve()
			.then(async () => {
				const text = outbox.read(entry);
				await uploadTaskReport({
					hubUrl: options.hubUrl,
					deviceId,
					credential: options.credential,
					entry,
					text,
				});
				outbox.accepted(entry);
			})
			.catch((error: unknown) => {
				outbox.failed(entry, error);
				console.warn(
					`[LocalTaskBridge] 报告上传未完成 task=${entry.id}，报告仍留在 outbox：`,
					error instanceof Error ? error.message : error,
				);
			});
	}

	return {
		deviceId,
		owns,
		inFlight: () => leases.size,
		close() {
			if (renewTimer) clearInterval(renewTimer);
			renewTimer = undefined;
			leases.clear();
		},
		async onTask(target, task) {
			if (!owns(target)) return false;
			const key = leaseKey(task.id, task.attemptId);

			if (leases.has(key)) return true;

			try {
				await Promise.resolve(
					hub.acceptTaskEvent(deviceId, {
						type: "task_event",
						taskId: task.id,
						botId: task.botId,
						attemptId: task.attemptId,
						leaseToken: task.leaseToken,
						leaseGeneration: task.leaseGeneration,
						status: "running",
					} as HubTaskEvent),
				);
			} catch (error) {
				console.warn(`[LocalTaskBridge] 认领被拒绝 task=${task.id}:`, error instanceof Error ? error.message : error);
				return false;
			}

			leases.set(key, {
				taskId: task.id,
				attemptId: task.attemptId,
				botId: task.botId,
				leaseToken: String(task.leaseToken ?? ""),
				leaseGeneration: task.leaseGeneration ?? 1,
				dirty: true,
				activitySequence: 0,
			});
			startRenewTimer();

			let sequence = 0;
			let lastProgress = 0;
			const onProgress = (value: Parameters<NonNullable<DeviceTaskCallbacks["onProgress"]>>[0]) => {
				markActivity(task);
				const activity = projectTaskActivity(value);
				if (!activity) return;
				const now = Date.now();
				if (now - lastProgress < progressIntervalMs) return;
				lastProgress = now;
				hub.acceptTaskProgress(deviceId, {
					type: "task_progress",
					taskId: task.id,
					botId: task.botId,
					attemptId: task.attemptId,
					sequence: ++sequence,
					...activity,
				} as DeviceTaskProgress);
			};

			let started: Promise<string>;
			try {
				started = runtime.onTask(task, undefined, {
					onStarted() {},
					onActivity: () => markActivity(task),
					onProgress,
					onPlanReady(taskId, plan) {
						if (taskId !== task.id) return Promise.resolve(false);
						markActivity(task);
						return Promise.resolve(
							hub.acceptTaskPlanReady(deviceId, {
								type: "task_plan_ready",
								taskId,
								botId: task.botId,
								attemptId: task.attemptId,
								plan,
							}),
						).catch(() => false);
					},
					onFullReport(taskId, attemptId, fullReport) {
						if (taskId !== task.id || attemptId !== task.attemptId) throw new Error("Report task binding mismatch");
						if (!runtime.reportOutbox?.get(task)) runtime.reportOutbox?.capture(task, fullReport);
					},
					onToolLifecycle(lifecycle) {
						markActivity(task);
						void Promise.resolve(
							hub.acceptTaskToolLifecycle(deviceId, {
								type: "task_tool_lifecycle",
								taskId: task.id,
								botId: task.botId,
								attemptId: task.attemptId,
								...lifecycle,
							} as DeviceTaskToolLifecycleFrame),
						).catch(() => undefined);
						onProgress({
							phase: "tool",
							toolName: lifecycle.toolName,
							text: lifecycle.outputSnippet || lifecycle.summary || `[Tool ${lifecycle.toolName} ${lifecycle.phase}]`,
						});
					},
					onInteractions(items) {
						markActivity(task);
						hub.acceptInteractions(deviceId, {
							type: "task_interactions",
							taskId: task.id,
							attemptId: task.attemptId,
							botId: task.botId,
							items,
						});
					},
				});
			} catch (error) {

				void settle(task, "failed", deviceTaskFailure(error));
				return true;
			}
			void started
				.then(
					(result) => settle(task, "completed", typeof result === "string" ? result : undefined),
					(error) => settle(task, "failed", deviceTaskFailure(error)),
				)
				.catch((error: unknown) => {
					console.warn(
						`[LocalTaskBridge] 终态写回异常 task=${task.id}:`,
						error instanceof Error ? error.message : error,
					);
				});
			return true;
		},
		async cancelTask(target, taskId, attemptId) {
			if (!owns(target)) return { stopped: false };
			try {
				return { stopped: runtime.cancelScheduledTask(taskId, attemptId) === true };
			} catch {
				return { stopped: false };
			}
		},
		async steerTask(target, taskId, attemptId, text) {
			if (!owns(target)) return { steered: false };
			try {
				return { steered: (await runtime.steerTask(taskId, text, attemptId)) === true };
			} catch {
				return { steered: false };
			}
		},
		async answerInteraction(target, answer) {
			if (!owns(target)) return false;
			try {
				return runtime.answerTaskInteraction(answer.taskId, answer.attemptId, answer) === true;
			} catch {
				return false;
			}
		},
	};
}

export type LocalTaskEventFrame = Omit<DeviceTaskEventFrame, "type">;

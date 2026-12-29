import type { HubTask } from "./store.js";

export const BOT_QUEUE_PRIORITIES = [0, 1, 2] as const;

export function sameBotConflict(a: { botId: string }, b: { botId: string }): boolean {
	return a.botId === b.botId;
}

export const BOT_QUEUE_MAX_PENDING = 12;

const ETA_SAMPLE = 20;
const ETA_FLOOR_MS = 5_000;
const ETA_CEIL_MS = 10 * 60_000;
const ETA_DEFAULT_MS = 30_000;

export function estimateBotTaskMs(tasks: readonly HubTask[], botId: string): number {
	const durations = tasks
		.filter(
			(task) =>
				task.botId === botId &&
				task.status === "completed" &&
				typeof task.updatedAt === "number" &&
				task.updatedAt > task.createdAt,
		)
		.map((task) => task.updatedAt - task.createdAt)
		.sort((a, b) => a - b)
		.slice(-ETA_SAMPLE);
	if (!durations.length) return ETA_DEFAULT_MS;
	const median = durations[Math.floor(durations.length / 2)];
	return Math.min(ETA_CEIL_MS, Math.max(ETA_FLOOR_MS, median));
}

export function estimateQueueWaitMs(tasks: readonly HubTask[], botId: string, position: number): number {
	return estimateBotTaskMs(tasks, botId) * (Math.max(0, position) + 1);
}

export function formatEta(ms: number): string {
	const seconds = Math.max(1, Math.round(ms / 1000));
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.round(seconds / 60);
	return `${minutes}min`;
}
export type BotQueuePriority = (typeof BOT_QUEUE_PRIORITIES)[number];

export function botQueuePriority(task: Pick<HubTask, "queuePriority" | "origin">): BotQueuePriority {
	const priority = task.queuePriority;
	if (priority === 0 || priority === 1 || priority === 2) return priority;
	return task.origin === "router" || task.origin === "webhook" || task.origin === "schedule" ? 2 : 1;
}

export function activeTaskForBot(
	tasks: readonly HubTask[],
	botId: string,
	dispatched: ReadonlySet<string>,
	exceptTaskId?: string,
): HubTask | undefined {
	return tasks.find(
		(task) =>
			task.botId === botId &&
			task.id !== exceptTaskId &&
			task.status !== "completed" &&
			task.status !== "failed" &&
			task.status !== "interrupted" &&
			(task.status === "running" || task.status === "waiting" || Boolean(task.leaseToken) || dispatched.has(task.id)),
	);
}

function parkedForBot(task: HubTask): boolean {
	return task.status === "queued" && task.blockReason === "bot_busy";
}

function queueOrder(a: HubTask, b: HubTask): number {
	return (
		botQueuePriority(a) - botQueuePriority(b) || a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
	);
}

function eligible(task: HubTask, dispatched: ReadonlySet<string>): boolean {
	return (
		!task.cancelRequested && !task.stopConfirmed && !task.leaseToken && !task.recoveryUntil && !dispatched.has(task.id)
	);
}

export function rankBotQueue(tasks: readonly HubTask[], dispatched: ReadonlySet<string>, botId?: string): HubTask[] {
	return tasks
		.filter((task) => parkedForBot(task) && eligible(task, dispatched) && (!botId || task.botId === botId))
		.sort(queueOrder);
}

export function queuePositionOf(
	tasks: readonly HubTask[],
	dispatched: ReadonlySet<string>,
	task: Pick<HubTask, "id" | "botId">,
): number {

	const queue = tasks
		.filter(
			(entry) =>
				entry.botId === task.botId && eligible(entry, dispatched) && (parkedForBot(entry) || entry.id === task.id),
		)
		.sort(queueOrder);
	const index = queue.findIndex((entry) => entry.id === task.id);
	return index < 0 ? 0 : index;
}

export function queuedReasonText(position: number, runningTaskId: string | undefined, etaMs?: number): string {
	const ahead = position + 1;
	const running = runningTaskId ? runningTaskId.slice(0, 8) : "—";
	const eta = etaMs === undefined ? "" : `，约 ${formatEta(etaMs)}`;
	const etaEn = etaMs === undefined ? "" : `, ~${formatEta(etaMs)}`;
	return ahead <= 1
		? `Bot 正在执行上一个任务（${running}${eta}）/ Bot is finishing the previous task${etaEn}`
		: `前面还有 ${ahead} 个任务（当前 ${running}${eta}）/ queued behind ${ahead} task(s)${etaEn}`;
}

export function queuePriorityForCreation(input: {
	direct: boolean;
	origin?: "human" | "router" | "webhook" | "schedule" | "work_item";
}): BotQueuePriority {
	if (input.direct) return 0;
	if (input.origin && input.origin !== "human" && input.origin !== "work_item") return 2;
	return 1;
}

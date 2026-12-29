import { formatBudget, type SchedulerOccurrence, type SchedulerTask } from "./scheduler-model.js";

export type SchedulerNoticeLevel = "info" | "warning" | "error";

export interface SchedulerNotice {
	level: SchedulerNoticeLevel;

	zh: string;
	en: string;
}

function verb(manual: boolean): { zh: string; en: string } {
	return manual ? { zh: "手动", en: "manually" } : { zh: "定时", en: "automatically" };
}

export function postponedNotice(task: Pick<SchedulerTask, "name">, nextSlot: number): SchedulerNotice {
	const at = new Date(nextSlot).toLocaleTimeString();
	return {
		level: "info",
		zh: `定时任务「${task.name}」上一轮仍在执行中，本次定时触发已顺延至下个周期（${at}）。`,
		en: `Scheduled task "${task.name}" is still running from previous turn; postponed to next interval (${at}).`,
	};
}

export function triggerFailedNotice(
	task: Pick<SchedulerTask, "name">,
	manual: boolean,
	error: string,
): SchedulerNotice {
	const v = verb(manual);
	return {
		level: "warning",
		zh: `定时任务「${task.name}」${v.zh}触发失败：${error}`,
		en: `Scheduled task "${task.name}" ${manual ? "manual" : "automatic"} run failed: ${error}`,
	};
}

export function budgetExceededNotice(task: Pick<SchedulerTask, "name">, budgetMs: number): SchedulerNotice {
	return {
		level: "warning",
		zh: `定时任务「${task.name}」已运行超过 ${formatBudget(budgetMs, "zh")}，正在停止本轮（这一轮结束前不会并发下一轮）。`,
		en: `Scheduled task "${task.name}" exceeded ${formatBudget(budgetMs, "en")}; stopping this run now (no overlap until it really ends).`,
	};
}

export function runSettledNotice(
	task: Pick<SchedulerTask, "name">,
	run: { manual: boolean; accepted: boolean; durationMs: number },
): SchedulerNotice {
	const v = verb(run.manual);
	const label = `⏰ ${task.name}`;
	const secs = Math.round(run.durationMs / 1000);
	return {
		level: "info",
		zh: run.accepted
			? `定时任务「${task.name}」${v.zh}触发已投递到它的对话（${secs}s）——${label}`
			: `定时任务「${task.name}」${v.zh}触发完成（${secs}s）——${label}`,
		en: run.accepted
			? `Scheduled task "${task.name}" ${v.en} delivered into its conversation (${secs}s) — ${label}`
			: `Scheduled task "${task.name}" ${v.en} finished (${secs}s) — ${label}`,
	};
}

export function runFailedNotice(
	task: Pick<SchedulerTask, "name">,
	run: { manual: boolean; error?: string },
): SchedulerNotice {
	const v = verb(run.manual);
	return {
		level: "warning",
		zh: `定时任务「${task.name}」${v.zh}触发失败：${run.error ?? "未知错误"}`,
		en: `Scheduled task "${task.name}" ${run.manual ? "manual" : "automatic"} run failed: ${run.error ?? "unknown error"}`,
	};
}

export function interruptedRunNotice(
	task: Pick<SchedulerTask, "name">,
	lost: SchedulerOccurrence | undefined,
): SchedulerNotice {
	const when = new Date(lost?.scheduledFor ?? Date.now()).toLocaleString();
	const runId = lost?.runId ?? "?";
	return {
		level: "warning",
		zh: `定时任务「${task.name}」上次触发（${when}，runId=${runId}）没有留下结果记录：结果未知。本次不会自动重投，需要的话请手动「立即运行」。`,
		en: `Scheduled task "${task.name}" was fired at ${when} (runId=${runId}) but never recorded a result: outcome unknown. It will not be re-fired automatically — use "Run now" if you need it.`,
	};
}

export function loadFailedNotice(error: string): SchedulerNotice {
	return {
		level: "error",
		zh: `定时任务库读取失败：${error}。本次启动不会触发任何定时任务；磁盘上的任务没有被删除，修好数据目录（或等占用进程退出）后重启即可恢复。`,
		en: `Failed to read the scheduled-task database: ${error}. No scheduled task will fire this session; tasks on disk were not deleted — fix the data directory (or wait for the other process to release it) and restart.`,
	};
}

export function missedOneShotNotice(task: Pick<SchedulerTask, "name">, slot: number): SchedulerNotice {
	const when = new Date(slot).toLocaleString();
	return {
		level: "warning",
		zh: `定时任务「${task.name}」是一次性提醒：${when} 那次触发在停机期间错过了，已暂停（不会改期到别的时刻）。需要的话点「立即运行」补一次。`,
		en: `Scheduled task "${task.name}" is a one-shot reminder: its trigger at ${when} was missed while the server was down, so it is paused (it is not rescheduled to another time). Use "Run now" if you still need it.`,
	};
}

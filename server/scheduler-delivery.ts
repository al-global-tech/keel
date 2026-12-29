import { resolve } from "node:path";
import { pick } from "./i18n.js";
import type { SchedulerExecutorResult, SchedulerTask } from "./scheduler-tasks.js";
import { describeMaterials, normalizeMaterials, planMaterialDelivery, stageMaterials } from "./material.js";

const DEFAULT_WAKE_ACCEPT_TIMEOUT_MS = 15 * 60_000;

export interface SchedulerDeliveryOptions {

	signal?: AbortSignal;

	wakeAcceptTimeoutMs?: number;
}

export interface SchedulerWakeReceipt {
	ok: boolean;
	conversationId?: string;
	sessionFile?: string;

	resumed?: boolean;
	error?: string;
}

export interface SchedulerDeliveryHost {

	wake(opts: {
		conversationId: string;
		sessionFile: string;
		cwd: string;
		text: string;
		taskId: string;
	}): Promise<SchedulerWakeReceipt>;

	headless(
		task: SchedulerTask,
	): Promise<{ ok: boolean; conversationId?: string; sessionFile?: string; error?: string }>;

	notice(level: "info" | "warning" | "error", text: string, textEn: string): void;

	lang?(): string;

	runCwd?(task: SchedulerTask): string | undefined;
}

export function hasConversationAddress(task: Pick<SchedulerTask, "conversationId" | "sessionFile">): boolean {
	return Boolean(String(task.sessionFile ?? "").trim() || String(task.conversationId ?? "").trim());
}

type WakeOutcome = { stopped: false; receipt: SchedulerWakeReceipt } | { stopped: true; error: string };

function waitForWake(
	pending: Promise<SchedulerWakeReceipt>,
	opts: SchedulerDeliveryOptions,
	lang: () => string,
): Promise<WakeOutcome> {
	const timeoutMs = Math.max(1, Math.floor(opts.wakeAcceptTimeoutMs ?? DEFAULT_WAKE_ACCEPT_TIMEOUT_MS));
	const signal = opts.signal;
	const stoppedError = (whyZh: string, whyEn: string): string =>
		pick(
			lang(),
			`投递等待${whyZh}：本轮结果未知（不转后台执行，避免同一轮跑两遍）`,
			`Delivery wait ${whyEn}: outcome unknown (not falling back to headless, so the same run cannot happen twice)`,
		);
	const aborted = () => stoppedError("已中止（预算到点 / 停机）", "aborted (budget reached / server stopping)");
	if (signal?.aborted) return Promise.resolve({ stopped: true, error: aborted() });
	return new Promise<WakeOutcome>((resolveOutcome) => {
		let done = false;
		let timer: ReturnType<typeof setTimeout> | null = null;
		const finish = (outcome: WakeOutcome): void => {
			if (done) return;
			done = true;
			if (timer) clearTimeout(timer);
			signal?.removeEventListener("abort", onAbort);
			resolveOutcome(outcome);
		};
		const onAbort = (): void => finish({ stopped: true, error: aborted() });
		signal?.addEventListener("abort", onAbort, { once: true });
		timer = setTimeout(
			() =>
				finish({
					stopped: true,
					error: stoppedError(
						`超时（${Math.round(timeoutMs / 1000)}s 内没有受理）`,
						`timed out (not accepted within ${Math.round(timeoutMs / 1000)}s)`,
					),
				}),
			timeoutMs,
		);

		timer.unref?.();
		pending.then(
			(receipt) => finish({ stopped: false, receipt }),
			(err: unknown) =>
				finish({ stopped: false, receipt: { ok: false, error: String((err as Error)?.message ?? err) } }),
		);
	});
}

function sameCwd(a: string, b: string): boolean {
	try {
		const na = resolve(a);
		const nb = resolve(b);
		return process.platform === "win32" ? na.toLowerCase() === nb.toLowerCase() : na === nb;
	} catch {
		return a === b;
	}
}

async function taskMaterialsManifest(task: SchedulerTask, host: SchedulerDeliveryHost, name: string): Promise<string> {
	const lang = () => host.lang?.() ?? "zh";
	const raw = task.materials ?? [];
	if (raw.length === 0) return "";
	const baseCwd = String(task.cwd ?? "").trim();
	const { materials, dropped } = await normalizeMaterials(raw, { cwd: baseCwd });
	if (dropped.length > 0) {
		console.warn(
			`[scheduler] ${task.id}: materials dropped — ${dropped.map((d) => `${d.reason}(${d.value})`).join(", ")}`,
		);

		const lost = dropped.filter((d) => d.reason !== "duplicate");
		if (lost.length > 0) {
			const values = lost.map((d) => d.value).join("、");
			host.notice(
				"warning",
				`定时任务「${name}」有 ${lost.length} 项材料本次无法使用（${values}），已跳过；把文件放到任务 cwd 后重新保存任务即可。`,
				`Scheduled task "${name}": ${lost.length} material(s) unusable this run (${values}) and skipped; re-save the task once the files are under its cwd.`,
			);
		}
	}

	const plan = planMaterialDelivery(materials, { hasFs: true, vision: false });
	const runCwd = String(host.runCwd?.(task) ?? "").trim() || baseCwd;
	let pointers = plan.pointers;
	if (baseCwd && runCwd && !sameCwd(runCwd, baseCwd)) {

		const { staged, failed } = await stageMaterials(plan.pointers, runCwd);
		pointers = staged;
		if (failed.length > 0) {
			const values = failed.map((f) => f.ref).join("、");
			console.warn(
				`[scheduler] ${task.id}: materials not staged — ${failed.map((f) => `${f.ref}: ${f.reason}`).join(", ")}`,
			);
			host.notice(
				"warning",
				`定时任务「${name}」的材料搬不到执行目录（${values}），本次执行可能读不到它们。`,
				`Scheduled task "${name}": materials could not be moved into the execution directory (${values}); this run may not be able to read them.`,
			);
		}
	}
	return describeMaterials(pointers, lang());
}

export async function deliverScheduledRun(
	task: SchedulerTask,
	host: SchedulerDeliveryHost,
	opts: SchedulerDeliveryOptions = {},
): Promise<SchedulerExecutorResult> {
	const name = String(task.name ?? "").trim() || task.id;
	const file = String(task.sessionFile ?? "").trim();
	const conversationId = String(task.conversationId ?? "").trim();
	let manifest = "";
	try {
		manifest = await taskMaterialsManifest(task, host, name);
	} catch (err) {

		console.warn(`[scheduler] ${task.id}: material preparation failed — ${String((err as Error)?.message ?? err)}`);
	}

	const prompt = manifest ? `${task.prompt}\n\n${manifest}` : task.prompt;
	const lang = () => host.lang?.() ?? "zh";
	const headless = async (why?: string): Promise<SchedulerExecutorResult> => {
		const r = await host.headless(manifest ? { ...task, prompt } : task);
		return {
			ok: r.ok,
			...(r.conversationId ? { conversationId: r.conversationId } : {}),
			...(r.sessionFile ? { sessionFile: r.sessionFile } : {}),

			...(r.error
				? { error: r.error }
				: why
					? { error: pick(lang(), `已转任务对话：${why}`, `Switched to task conversation: ${why}`) }
					: {}),
		};
	};

	if (task.newConversationPerRun) return headless();

	if (!hasConversationAddress(task)) {
		if (task.ownConversation) {

			const first = await headless();
			if (first.ok) {
				host.notice(
					"info",
					`定时任务「${name}」已建好任务对话：报告就留在那条对话里，之后每次都在同一条里继续（可从历史或任务面板打开）。`,
					`Scheduled task "${name}" now has its own conversation; the report stays there and later runs continue in the same one (open it from History or the Scheduled tasks panel).`,
				);
			}
			return first;
		}

		return headless();
	}

	const text = pick(lang(), `[定时任务 ${name}] ${prompt}`, `[Scheduled task ${name}] ${prompt}`);
	let wakeOutcome: WakeOutcome;
	try {
		wakeOutcome = await waitForWake(
			host.wake({
				conversationId,
				sessionFile: file,
				cwd: String(task.cwd ?? ""),
				text,
				taskId: task.id,
			}),
			opts,
			lang,
		);
	} catch (err) {
		wakeOutcome = { stopped: false, receipt: { ok: false, error: String((err as Error)?.message ?? err) } };
	}
	if (wakeOutcome.stopped) {

		return { ok: false, error: wakeOutcome.error };
	}
	const receipt = wakeOutcome.receipt;

	if (receipt.ok) {
		if (receipt.resumed) {
			host.notice(
				"info",
				`定时任务「${name}」的原对话当时没打开，已按转录恢复并投递到原对话；报告就在那条对话里（可从历史或「定时任务」面板打开）。`,
				`Scheduled task "${name}": the original conversation was closed, so it was reopened from its transcript and the report was delivered there (openable from History or the Scheduled tasks panel).`,
			);
		}
		return {
			ok: true,

			accepted: true,
			...(receipt.conversationId ? { conversationId: receipt.conversationId } : {}),
			...(receipt.sessionFile ? { sessionFile: receipt.sessionFile } : {}),

			...(receipt.sessionFile || receipt.conversationId
				? {
						backfill: {
							...(receipt.conversationId ? { conversationId: receipt.conversationId } : {}),
							...(receipt.sessionFile ? { sessionFile: receipt.sessionFile } : {}),
						},
					}
				: {}),
		};
	}

	const why = receipt.error ?? pick(lang(), "原对话不可用", "original conversation unavailable");
	if (task.ownConversation) {

		host.notice(
			"warning",
			`定时任务「${name}」的任务对话不在了（${why}），已新建一条继续；之后都会落在新的这条里。`,
			`Scheduled task "${name}": its own conversation is gone (${why}); a new one was created and will be reused from now on.`,
		);
		return headless(why);
	}

	host.notice(
		"warning",
		`定时任务「${name}」没能投递到原对话（${why}），本次改在任务对话里执行；任务绑定不变，报告可在「定时任务」面板的调度历史里查看。`,
		`Scheduled task "${name}" could not reach its original conversation (${why}); this run ran in the task conversation instead. The binding is unchanged and the report is in the Scheduled tasks panel history.`,
	);
	return headless(why);
}

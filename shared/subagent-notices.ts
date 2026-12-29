export interface SubagentNoticeItem {
	id: string;
	type: string;
	title: string;
	state: "done" | "failed";
	output: string;
	error?: string;
}

export interface SubagentNoticeOptions {
	now(): number;

	deliver(parentId: string, text: string): Promise<void>;

	markNotified(runId: string): void;

	markNotifyFailed(runId: string, reason: string): void;

	isNoticeSettled(runId: string): boolean;

	warn(text: string, textEn: string): void;

	batchDelayMs?: number;

	burstWindowMs?: number;
	burstMax?: number;
}

export interface SubagentNotices {

	announce(input: { parentId: string; isDisposed: () => boolean; item: SubagentNoticeItem }): void;

	pending(): number;
}

interface Outbox {
	isDisposed: () => boolean;

	owed: SubagentNoticeItem[];

	ids: Set<string>;
	timer?: ReturnType<typeof setTimeout>;

	holdUntil?: number;

	dispatchedAt?: number;
	dispatched: number;
}

const DEFAULT_BATCH_DELAY_MS = 400;
const DEFAULT_BURST_WINDOW_MS = 60_000;
const DEFAULT_BURST_MAX = 2;

export const SUBAGENT_NOTICE_HEADER = "[子代理执行完成通知]";

export const LEGACY_SUBAGENT_NOTICE_HEADER_EN = "[Subagent Execution Completion Notice]";

export function shouldAutoNotify(notifyOnDone?: boolean | "manual"): boolean {
	return notifyOnDone !== false && notifyOnDone !== "manual";
}

export function renderSubagentNotice(items: readonly SubagentNoticeItem[]): string {
	const lines: string[] = [`${SUBAGENT_NOTICE_HEADER} 共有 ${items.length} 个子代理已完成：`, ""];
	for (const item of items) {
		const badge = item.state === "done" ? "✅ 正常完成" : `❌ 执行失败${item.error ? `（${item.error}）` : ""}`;
		lines.push(`- **${item.id}**（${item.type} · ${item.title}）— ${badge}`);
		const summary = item.output.trim().slice(-500);
		if (summary) {
			lines.push(`  - 产出摘要:`);
			lines.push(`  > ${summary.replace(/\r?\n/g, "\n  > ")}`);
		}
	}
	return lines.join("\n");
}

export function createSubagentNotices(options: SubagentNoticeOptions): SubagentNotices {
	const batchDelayMs = options.batchDelayMs ?? DEFAULT_BATCH_DELAY_MS;
	const burstWindowMs = options.burstWindowMs ?? DEFAULT_BURST_WINDOW_MS;

	const burstMax = Math.max(1, options.burstMax ?? DEFAULT_BURST_MAX);
	const outboxes = new Map<string, Outbox>();

	const schedule = (parentId: string, box: Outbox, at: number): void => {
		if (box.timer) clearTimeout(box.timer);
		box.timer = setTimeout(
			() => {
				box.timer = undefined;
				flush(parentId, box);
			},
			Math.max(0, at - options.now()),
		);
		box.timer.unref?.();
	};

	const flush = (parentId: string, box: Outbox): void => {
		if (outboxes.get(parentId) !== box || box.owed.length === 0) return;
		if (box.isDisposed()) {

			box.owed.length = 0;
			box.ids.clear();
			outboxes.delete(parentId);
			return;
		}
		const at = options.now();
		if (box.holdUntil !== undefined && at < box.holdUntil) {
			schedule(parentId, box, box.holdUntil);
			return;
		}
		const inWindow = box.dispatchedAt !== undefined && at - box.dispatchedAt < burstWindowMs;
		if (inWindow && box.dispatched >= burstMax) {

			box.holdUntil = box.dispatchedAt! + burstWindowMs;
			schedule(parentId, box, box.holdUntil);
			return;
		}

		const batch = box.owed.splice(0);
		box.dispatched = inWindow ? box.dispatched + 1 : 1;
		box.dispatchedAt = at;
		box.holdUntil = undefined;
		const text = renderSubagentNotice(batch);

		void (async () => {
			try {
				await options.deliver(parentId, text);
				for (const item of batch) options.markNotified(item.id);
			} catch (error) {
				const reason = error instanceof Error ? error.message : String(error);
				for (const item of batch) options.markNotifyFailed(item.id, reason);
				options.warn(
					`子代理完成通知未能投递（${batch.length} 个）：${reason}`,
					`Subagent completion notice could not be delivered (${batch.length}): ${reason}`,
				);
			} finally {

				for (const item of batch) box.ids.delete(item.id);
				if (box.owed.length > 0) schedule(parentId, box, options.now() + batchDelayMs);

				else if (
					box.ids.size === 0 &&
					box.dispatchedAt !== undefined &&
					options.now() - box.dispatchedAt >= burstWindowMs &&
					outboxes.get(parentId) === box
				)
					outboxes.delete(parentId);
			}
		})().catch(() => {

		});
	};

	return {
		announce({ parentId, isDisposed, item }): void {
			if (!item.id || options.isNoticeSettled(item.id)) return;
			let box = outboxes.get(parentId);
			if (!box) {
				box = { isDisposed, owed: [], ids: new Set(), dispatched: 0 };
				outboxes.set(parentId, box);
			}
			box.isDisposed = isDisposed;
			if (box.ids.has(item.id)) return;
			box.ids.add(item.id);
			box.owed.push(item);

			schedule(parentId, box, Math.max(options.now() + batchDelayMs, box.holdUntil ?? 0));
		},
		pending: () => [...outboxes.values()].filter((box) => box.owed.length > 0 || box.ids.size > 0).length,
	};
}

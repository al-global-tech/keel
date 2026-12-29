import type { UniversalConversation } from "./universal-types.js";

export interface DelegateDispatchHost {

	readonly getConversation: (id: string) => UniversalConversation | undefined;

	readonly createExecutor: (parent: UniversalConversation, title: string) => UniversalConversation;

	readonly setDelegateConvId: (parentId: string, execId: string | null) => void;

	readonly sendTo: (conv: UniversalConversation, text: string) => void;
	readonly notice: (level: "info" | "error", text: string, textEn: string) => void;
	readonly lang: () => string;
	readonly flush: () => void;
}

const truncate = (text: string, max = 120): string => (text.length > max ? `${text.slice(0, max)}…` : text);

export function dispatchToDelegate(
	host: DelegateDispatchHost,
	reviewer: UniversalConversation,
	text: string,
	attachments?: unknown,
): boolean {
	if (reviewer.delegateMode !== true) return false;
	if (reviewer.planMode === true) return false;
	const trimmed = text.trim();
	if (!trimmed) return false;

	const existing = reviewer.delegateConvId ? host.getConversation(reviewer.delegateConvId) : undefined;
	const executor =
		existing ?? host.createExecutor(reviewer, host.lang().startsWith("zh") ? "委派执行" : "Delegate executor");
	if (!existing) host.setDelegateConvId(reviewer.id, executor.id);

	try {
		host.sendTo(executor, trimmed);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		host.notice(
			"error",
			`审查者模式：派活失败（${message}）。可关闭审查者模式后重试。`,
			`Reviewer mode: dispatch failed (${message}). Turn reviewer mode off and retry.`,
		);
		host.flush();
		return false;
	}

	host.notice(
		"info",
		`🔎 已派给执行对话：${truncate(trimmed)}（本对话只审阅）`,
		`🔎 Dispatched to the executor conversation: ${truncate(trimmed)} (this conversation reviews only)`,
	);
	host.flush();
	void attachments;
	return true;
}

export function delegateCompletionNotice(executor: UniversalConversation): { text: string; textEn: string } | null {
	const last = [...executor.messages].reverse().find((message) => message.role === "assistant");
	const raw = (last?.content ?? [])
		.map((block) => (block.type === "text" ? block.text : ""))
		.filter(Boolean)
		.join(" ");
	const summary = truncate(raw.replace(/\s+/g, " ").trim());
	if (!summary) return null;
	return { text: `🔎 执行对话已完成：${summary}`, textEn: `🔎 Executor finished: ${summary}` };
}

import type { Conversation, ConversationRegistry } from "../kernel/conversation/index.js";
import type { PromptEntry } from "./prompt-entry.js";

export interface BlankChatRuntime {
	isDisposed(): boolean;
	registry: ConversationRegistry<Conversation>;
	options: { sessions?: { ensure(conv: Conversation): Promise<unknown> } };
	optionalFrames?: () => { pushSettings(): void } | undefined;
	publisher: { request(): void };
}

export function createBlankChatOp(
	runtime: BlankChatRuntime,
	promptEntry: PromptEntry,
	displacePrevious: (conv: Conversation) => void,
): () => Promise<boolean> {
	return async () => {
		if (runtime.isDisposed()) return false;
		const previous = runtime.registry.activeConv();
		const conv = promptEntry.startNewChat(undefined, false, undefined, false);
		if (!conv) return false;
		if (previous && previous.id !== conv.id) displacePrevious(previous);
		if (runtime.options.sessions) {
			void runtime.options.sessions.ensure(conv).catch((err) => {
				console.error("[vacateActive session.ensure error]", err);
			});
		}
		promptEntry.publishNewChat(true);
		return true;
	};
}

export function isConvBackgroundActive(
	retainEvidence:
		| ((conv: Conversation) => {
				hasActiveSubagentRun?: boolean;
				hasPendingWake?: boolean;
				hasRunningBackgroundTask?: boolean;
		  })
		| undefined,
	conv: Conversation,
): boolean {
	const ev = retainEvidence?.(conv);
	return Boolean(ev?.hasActiveSubagentRun || ev?.hasPendingWake || ev?.hasRunningBackgroundTask);
}

export function applyConversationApprovalPolicy(
	runtime: Pick<BlankChatRuntime, "registry" | "optionalFrames" | "publisher">,
	partial: { conversationId?: string; allowAll?: boolean; categories?: string[] },
): void {
	const conv = partial.conversationId ? runtime.registry.get(partial.conversationId) : runtime.registry.activeConv();
	if (!conv || conv.meta.kind === "subagent") return;
	conv.setApprovalPolicy({ allowAll: partial.allowAll, categories: partial.categories });
	runtime.optionalFrames?.()?.pushSettings();
	runtime.publisher.request();
}

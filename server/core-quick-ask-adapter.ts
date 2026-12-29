import type {
	QuickAskConversationReadInput,
	QuickAskConversationReadPort,
} from "./core/runtime/contracts/quick-ask.js";
import {
	captureQuickAskConversation,
	readQuickAskHistoryConversation,
	type QuickAskConversationSnapshot,
} from "./quick-ask-context.js";

export function createCoreQuickAskAdapter(): QuickAskConversationReadPort {
	return {
		async read(
			input: QuickAskConversationReadInput,
			signal: AbortSignal,
		): Promise<QuickAskConversationSnapshot | undefined> {
			signal.throwIfAborted();
			const conv = input.conversation;
			if (!conv) {

				return input.source.sessionFile ? readQuickAskHistoryConversation(input.source, signal) : undefined;
			}

			if (conv.terminalId !== undefined) return undefined;
			return captureQuickAskConversation(conv.title, conv.sessionFile, conv.messages ?? [], conv.cwd);
		},
	};
}

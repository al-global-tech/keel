import type { QuickAskConversationSnapshot, QuickAskConversationSource } from "../contracts/plugin.js";
import type { QuickAskConversationReadPort } from "../contracts/quick-ask.js";
import type { Conversation, ConversationRegistry } from "../kernel/conversation/index.js";
import { readQuickAskConversation } from "../domains/quick-ask/index.js";
import type { SessionRegistry } from "./session-registry.js";

export interface QuickAskRuntime {
	readonly registry: ConversationRegistry<Conversation>;
	readonly options: {
		readonly sessions?: SessionRegistry;

		readonly quickAskConversation?: () => QuickAskConversationReadPort | undefined;

		readonly nativeCliOf?: (conversationId: string) => { terminalId: string; preset: string } | undefined;
	};
}

export interface QuickAskHandlers {
	readQuickAskConversation(
		source: QuickAskConversationSource,
		signal: AbortSignal,
	): Promise<QuickAskConversationSnapshot | undefined>;
}

export function createQuickAskHandlersFor(runtime: QuickAskRuntime): QuickAskHandlers {
	return {
		readQuickAskConversation(source, signal) {
			return readQuickAskConversation(source, signal, {
				registry: runtime.registry,
				messagesOf: (id) => {
					const session = runtime.options.sessions?.get(id)?.session;
					return session?.messages as readonly { role: string; content?: unknown }[] | undefined;
				},
				...(runtime.options.nativeCliOf ? { nativeCliOf: runtime.options.nativeCliOf } : {}),
				port: () => runtime.options.quickAskConversation?.(),
			});
		},
	};
}

import type { ConversationId } from "../../contracts/ids.js";
import type { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";
import type { ServerMessage } from "../../../../../shared/protocol.js";
import { getCompactedMessages, type SessionManagerLike } from "./compacted-history.js";

export interface CompactedMessagesOptions {
	registry: ConversationRegistry<Conversation>;

	managerOf(conversationId: ConversationId): SessionManagerLike | undefined;

	seqOf?(conversationId: ConversationId): ((message: unknown) => number) | undefined;
	emit(msg: ServerMessage): void;
}

export interface CompactedMessagesHandlers {
	getCompactedMessages(compactionMessageId: string, targetConvId?: string): void;
}

export function createCompactedMessagesHandlers(options: CompactedMessagesOptions): CompactedMessagesHandlers {
	return {
		getCompactedMessages(compactionMessageId: string, targetConvId?: string): void {
			const conv = targetConvId ? options.registry.get(targetConvId) : options.registry.activeConv();
			const manager = conv ? options.managerOf(conv.id) : undefined;
			if (!conv || !manager) {
				options.emit({
					type: "compacted_messages_result",
					compactionMessageId,
					conversationId: conv?.id ?? targetConvId ?? options.registry.activeId(),
					messages: [],

					error: "compactedHistoryNotFound",
				});
				return;
			}
			const result = getCompactedMessages(manager, compactionMessageId, options.seqOf?.(conv.id));
			options.emit({
				type: "compacted_messages_result",
				compactionMessageId,
				conversationId: conv.id,
				messages: result.messages,
				...(result.error ? { error: result.error } : {}),
			});
		},
	};
}

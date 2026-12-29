import type { Conversation } from "../kernel/conversation/index.js";
import type { SessionRegistry } from "./session-registry.js";

export function openedMessageCount(sessions: Pick<SessionRegistry, "get"> | undefined, conversationId: string): number {
	const messages = sessions?.get(conversationId)?.session.messages;
	return Array.isArray(messages) ? messages.length : 0;
}

export function conversationHasContent(
	sessions: Pick<SessionRegistry, "get"> | undefined,
	conversation: Conversation,
): boolean {
	if (sessions?.get(conversation.id)) return openedMessageCount(sessions, conversation.id) > 0;
	return conversation.meta.sessionFile !== undefined;
}

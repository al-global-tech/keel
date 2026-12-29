import { normalizePathKey } from "../../projects-schema.js";

export interface BotChatConversationRef {
	id: string;

	botId?: string;

	cwd?: string;
	isSubagent?: boolean;
	isEphemeral?: boolean;
	nativeCli?: unknown;

	transferring?: boolean;
	lastActiveAt?: number;
}

export function sameWorkspace(a?: string, b?: string): boolean {
	if (!a || !b) return false;
	return normalizePathKey(a) === normalizePathKey(b);
}

export function pickBotChatConversation<T extends BotChatConversationRef>(
	conversations: readonly T[],
	botId: string,
	activeId?: string,
): T | undefined {
	let best: T | undefined;
	for (const conv of conversations) {
		if (conv.botId !== botId) continue;
		if (conv.isSubagent || conv.isEphemeral || conv.nativeCli || conv.transferring) continue;
		if (conv.id === activeId) return conv;
		if (!best || (conv.lastActiveAt ?? 0) > (best.lastActiveAt ?? 0)) best = conv;
	}
	return best;
}

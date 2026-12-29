import type { ConversationId } from "./ids.js";

export interface BotChatTarget {
	id: string;
	name?: string;

	cwd: string;

	revision?: number;
	model?: { provider: string; modelId: string };
}

export interface BotChatSessionEntry {
	type?: string;
	customType?: string;
	data?: unknown;
}

export interface BotChatSessionBinding {
	bot?: { id: string; name: string; revision?: number };
	model?: { provider: string; modelId: string };
	readOnly?: boolean;
	warningNotice?: { text: string; textEn: string };
}

export interface BotToolFace {

	allows(name: string): boolean;

	tools(): readonly unknown[];
}

export interface BotChatPort {

	resolve(botId: string): BotChatTarget | undefined | Promise<BotChatTarget | undefined>;

	latestTranscript(botId: string, cwd: string): string | undefined;

	sessionDir?(botId: string): string;

	resolveTranscriptBot?(sessionFile: string): { id: string } | undefined;

	bindTranscriptSession?(input: {
		botId?: string;
		cwd: string;
		fallbackModel?: string;
		entries: readonly BotChatSessionEntry[];
		appendCustomEntry(customType: string, data?: unknown): void;
	}): Promise<BotChatSessionBinding>;

	rebindIfStale?(conversationId: ConversationId, botId: string, target: BotChatTarget): Promise<void>;

	toolFace?(input: { clientId: string; botId?: string }): BotToolFace | undefined;

	prepareChat?(botId: string): Promise<void> | void;

	creationTool?(): unknown | undefined;
}

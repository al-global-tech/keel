import type { QuickAskConversationSnapshot, QuickAskConversationSource } from "./plugin.js";

export interface QuickAskConversationFacts {
	title: string;
	sessionFile?: string;
	cwd: string;

	messages?: readonly { role: string; content?: unknown }[];

	terminalId?: string;

	preset?: string;
}

export interface QuickAskConversationReadInput {
	source: QuickAskConversationSource;

	conversation?: QuickAskConversationFacts;
}

export interface QuickAskConversationReadPort {
	read(input: QuickAskConversationReadInput, signal: AbortSignal): Promise<QuickAskConversationSnapshot | undefined>;
}

import type { TranscriptInputMessage } from "./core/runtime/transcript-input.js";
import type { ClaimView } from "./claim-store.js";

export { toTranscriptInput, type TranscriptInputMessage } from "./core/runtime/transcript-input.js";

export interface ConversationListEntry {
	id: string;
	title: string;
	cwd: string;
	messageCount: number;
	isStreaming: boolean;
	isSubagent: boolean;
	parentId?: string;
}

export interface HistorySessionEntry {
	path: string;
	name?: string;
	firstMessage: string;
	messageCount: number;
	modified: number;
	cwd: string;
}

export interface ConversationReadHost {
	listRunningConversations(): ConversationListEntry[];
	readRunningConversation(
		id: string,
	): { title: string; cwd: string; isSubagent: boolean; messages: TranscriptInputMessage[] } | undefined;
	listHistorySessions(scope: "current" | "all", cwd: string): Promise<HistorySessionEntry[]>;
	readHistorySession(path: string): Promise<
		| {
				title: string;
				cwd: string;
				sessionPath: string;
				messages: TranscriptInputMessage[];
		  }
		| undefined
	>;

	listClaims?(cwd: string): ClaimView[];
}

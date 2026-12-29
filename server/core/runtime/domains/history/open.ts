import { readFile as readFileFromDisk } from "node:fs/promises";
import type { UiMessage } from "../../../../../shared/protocol.js";
import { Conversation, type ConversationRegistry } from "../../kernel/conversation/index.js";
import { newConversationId } from "../../kernel/conversation/new-id.js";
import { projectTranscriptText } from "./transcript.js";

export interface OpenHistoryInput {
	registry: ConversationRegistry<Conversation>;
	clientId: string;
	cwd: string;

	entry: { sessionFile: string; title: string; id?: string };
	now: number;

	readFile?: (path: string) => Promise<string>;
}

export interface OpenedHistoryConversation {
	conversation: Conversation;
	messages: UiMessage[];
	skippedLines: number;
}

const UNAVAILABLE_SKIPPED_LINES = 1;

function readTranscriptFile(path: string): Promise<string> {
	return readFileFromDisk(path, "utf8");
}

function conversationOf(input: OpenHistoryInput): Conversation {
	const opened = input.registry.bySessionFile(input.entry.sessionFile);
	if (opened) return input.registry.activate(opened.id);
	const entryId = input.entry.id?.trim();
	const conversation = new Conversation({
		id: entryId || newConversationId(),
		clientId: input.clientId,
		cwd: input.cwd,
		kind: "user",
		createdAt: input.now,
		title: input.entry.title,
		sessionFile: input.entry.sessionFile,
	});
	input.registry.add(conversation);
	return input.registry.activate(conversation.id);
}

export async function openHistoryConversation(input: OpenHistoryInput): Promise<OpenedHistoryConversation> {
	const conversation = conversationOf(input);
	let text: string;
	try {
		text = await (input.readFile ?? readTranscriptFile)(input.entry.sessionFile);
	} catch {
		return { conversation, messages: [], skippedLines: UNAVAILABLE_SKIPPED_LINES };
	}
	try {
		const projected = projectTranscriptText(text);
		return { conversation, messages: projected.projection.messages, skippedLines: projected.skippedLines };
	} catch {
		return { conversation, messages: [], skippedLines: UNAVAILABLE_SKIPPED_LINES };
	}
}

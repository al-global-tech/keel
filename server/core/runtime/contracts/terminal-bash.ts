import type { ServerLang } from "../i18n.js";
import type { NoteStructured } from "./session.js";

export interface TerminalBashRequest {
	clientId: string;
	conversationId: string;

	cwd: string;

	manager: unknown;

	kills: Set<AbortController>;
	lang: () => ServerLang;

	deliverNote(conversationId: string, text: string, structured?: NoteStructured): Promise<void>;
}

export interface TerminalBashTool {
	name: string;
	label?: string;
	description?: string;
	promptSnippet?: string;
	promptGuidelines?: readonly string[];
	parameters?: unknown;
	execute: (...args: never[]) => unknown;
}

export type TerminalBashFactory = (request: TerminalBashRequest) => TerminalBashTool | undefined;

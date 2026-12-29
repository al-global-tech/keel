import { toolCallRefsOfContent } from "./conversation-touches.js";

export interface TranscriptInputMessage {
	role: string;
	content?: unknown;
	toolName?: string;
	isError?: boolean;
	command?: string;
	output?: string;
	summary?: string;
	details?: unknown;
	timestamp?: number;
	toolCalls?: { name: string; args?: unknown }[];
}

function fillToolCalls(target: TranscriptInputMessage, content: unknown): void {
	const refs = toolCallRefsOfContent(content);
	if (refs.length > 0) target.toolCalls = refs;
}

export function toTranscriptInput(m: unknown): TranscriptInputMessage {
	const role = (m as { role?: unknown }).role;
	const r = typeof role === "string" ? role : "unknown";
	const base: TranscriptInputMessage = { role: r };
	const anyM = m as Record<string, unknown>;
	if (typeof anyM.content !== "undefined") {
		base.content = anyM.content;
		fillToolCalls(base, anyM.content);
	}
	if (typeof anyM.toolName === "string") base.toolName = anyM.toolName;
	if (typeof anyM.isError === "boolean") base.isError = anyM.isError;
	if (typeof anyM.command === "string") base.command = anyM.command;
	if (typeof anyM.output === "string") base.output = anyM.output;
	if (typeof anyM.summary === "string") base.summary = anyM.summary;
	if (typeof anyM.details !== "undefined") base.details = anyM.details;
	if (typeof anyM.timestamp === "number") base.timestamp = anyM.timestamp;
	return base;
}

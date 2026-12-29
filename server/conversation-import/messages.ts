import type { UiContentBlock, UiMessage } from "../../shared/protocol.js";
import { cleanTranscriptUserText } from "../core/runtime/injected-prompt.js";
import { stripAnsi } from "./jsonl.js";

export const MAX_TOOL_OUTPUT_CHARS = 4000;

export const MAX_IMPORTED_MESSAGES = 4000;

export interface DraftBlock {
	type: string;
	[key: string]: unknown;
}

export class ImportedMessages {
	private readonly items: UiMessage[] = [];
	constructor(private readonly prefix: string) {}

	get length(): number {
		return this.items.length;
	}

	push(role: string, content: UiContentBlock[], timestamp?: number, extra?: Partial<UiMessage>): void {
		if (content.length === 0) return;
		const message: UiMessage = {
			id: `${this.prefix}-${this.items.length}`,
			role,
			content,
		};
		if (timestamp && Number.isFinite(timestamp)) message.timestamp = timestamp;
		if (extra) Object.assign(message, extra);
		this.items.push(message);
	}

	text(role: string, text: string, timestamp?: number, extra?: Partial<UiMessage>): void {
		const trimmed = role === "user" ? cleanImportedUserText(text) : stripAnsi(text).trim();
		if (!trimmed) return;
		this.push(role, [{ type: "text", text: trimmed }], timestamp, extra);
	}

	userText(parts: readonly string[], timestamp?: number): void {
		this.text("user", parts.join("\n"), timestamp);
	}

	toolResult(callId: string, output: string, isError: boolean, timestamp?: number): void {
		if (!callId) return;
		const trimmed = stripAnsi(output).trim();
		const content: UiContentBlock[] = [];
		if (trimmed) {
			const truncated = trimmed.length > MAX_TOOL_OUTPUT_CHARS;
			content.push({
				type: "text",
				text: truncated ? `${trimmed.slice(0, MAX_TOOL_OUTPUT_CHARS)}…` : trimmed,
				...(truncated ? { truncated: true } : {}),
			});
		}
		this.push("toolResult", content, timestamp, { toolCallId: callId, isError });
	}

	toArray(): UiMessage[] {
		return this.items.slice(-MAX_IMPORTED_MESSAGES);
	}
}

export function argumentsText(value: unknown): string {
	if (typeof value === "string") return value;
	if (value === undefined) return "";
	try {
		return JSON.stringify(value);
	} catch {
		return "";
	}
}

export function cwdFromUri(value: unknown): string {
	if (typeof value === "string") return decodeFileUri(value);
	if (Array.isArray(value)) {
		for (const item of value) {
			const path = decodeFileUri(item);
			if (path) return path;
		}
	}
	return "";
}

function decodeFileUri(value: unknown): string {
	if (typeof value !== "string" || !value.trim()) return "";
	const raw = value.trim();
	if (!raw.startsWith("file://")) return raw;
	const withoutScheme = raw.slice("file://".length);

	if (!withoutScheme.startsWith("/")) return "";
	try {
		return decodeURIComponent(withoutScheme);
	} catch {
		return withoutScheme;
	}
}

export {
	isInjectedPromptText as isInjectedUserText,
	stripInjectedPromptPreamble as stripPromptPreamble,
} from "../core/runtime/injected-prompt.js";

export function cleanImportedUserText(text: string): string {
	return cleanTranscriptUserText(stripAnsi(text)).trim();
}

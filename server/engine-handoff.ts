import type { DispatchSession } from "./engine-service.js";
import type { EngineId, UiMessage } from "../shared/protocol.js";

export interface HandoffSource {
	convId: string;
	cwd: string;
	messages: UiMessage[];
}

function extractMessageText(msg: UiMessage): string {
	if (!Array.isArray(msg.content)) return "";
	const parts: string[] = [];
	for (const block of msg.content) {
		if (block && block.type === "text" && typeof block.text === "string") {
			const trimmed = block.text.trim();
			if (trimmed) parts.push(trimmed);
		}
	}
	return parts.join("\n");
}

export function extractHandoffSource(cs: DispatchSession | undefined): HandoffSource | null {
	if (!cs) return null;
	const convId = cs.activeConversationId?.();
	if (!convId) return null;
	const messages = cs.getMessagesOfConversation?.(convId);
	if (!Array.isArray(messages) || messages.length === 0) return null;
	return {
		convId,
		cwd: cs.cwd,
		messages,
	};
}

export function buildEngineHandoffPrompt(
	messages: UiMessage[],
	sourceEngine: EngineId,
	maxChars = 6000,
): string | undefined {
	const lines: string[] = [];
	for (const m of messages) {
		if (m.role !== "user" && m.role !== "assistant") continue;
		const text = extractMessageText(m);
		if (!text) continue;
		const speaker = m.role === "user" ? "User" : "Assistant";
		const clipped = text.length > 1200 ? `${text.slice(0, 1200)}…` : text;
		lines.push(`${speaker}: ${clipped}`);
	}
	if (lines.length === 0) return undefined;

	const kept: string[] = [];
	let total = 0;
	for (let i = lines.length - 1; i >= 0; i--) {
		const line = lines[i]!;
		if (total + line.length + 1 > maxChars && kept.length > 0) break;
		kept.unshift(line);
		total += line.length + 1;
	}

	return [
		`[Cross-engine handoff from ${sourceEngine}]`,
		"Below is the recent conversation history from the previous engine. Continue seamlessly from this context:",
		"",
		...kept,
		"",
		"[Current user request]",
	].join("\n");
}

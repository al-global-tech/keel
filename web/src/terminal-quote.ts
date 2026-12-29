import { readTextQuote } from "../../shared/text-quote.js";
import type { TextQuote } from "./types";

export const TERMINAL_QUOTE_MAX_CHARS = 20000;

export function terminalQuoteText(raw: string, maxChars: number = TERMINAL_QUOTE_MAX_CHARS): string {
	const lines = String(raw ?? "")
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((line) => line.replace(/\s+$/, ""));
	while (lines.length > 0 && !lines[lines.length - 1]) lines.pop();
	let text = lines.join("\n");
	if (maxChars > 0 && text.length > maxChars) {
		text = text.slice(text.length - maxChars);
		const firstBreak = text.indexOf("\n");
		if (firstBreak >= 0) text = text.slice(firstBreak + 1);
	}
	return text;
}

export function terminalViewportText(buffer: { rows: number; viewportY: number; line(y: number): string }): string {
	const rows = Number.isFinite(buffer.rows) ? Math.max(0, Math.trunc(buffer.rows)) : 0;
	const start = Number.isFinite(buffer.viewportY) ? Math.max(0, Math.trunc(buffer.viewportY)) : 0;
	const out: string[] = [];
	for (let y = start; y < start + rows; y++) out.push(buffer.line(y) ?? "");
	return out.join("\n");
}

export function buildTerminalQuote(input: {
	text: string;
	terminalId: string;
	sessionId?: string;
	maxChars?: number;
}): TextQuote | null {
	const text = terminalQuoteText(input.text, input.maxChars ?? TERMINAL_QUOTE_MAX_CHARS);
	if (!text.trim()) return null;
	return readTextQuote({
		text,
		messageId: `terminal:${input.terminalId}`,
		role: "bashExecution",
		...(input.sessionId ? { sessionId: input.sessionId } : {}),
	});
}

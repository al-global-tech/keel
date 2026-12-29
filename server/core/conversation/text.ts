const ANSI = /\u001B\[[0-9;]*[A-Za-z]/g;

export function stripAnsi(text: string): string {
	return text.includes("\u001B") ? text.replace(ANSI, "") : text;
}

const INJECTED_PREFIXES = [
	"# AGENTS.md instructions",
	"<user_instructions>",
	"<environment_context>",
	"<INSTRUCTIONS>",
	"<skills_instructions>",
	"<system-reminder>",
	"<world_state>",
	"<multi_agent_",
	"<user_query>",
];

export function isInjectedText(text: string): boolean {
	const head = text.trimStart();
	return INJECTED_PREFIXES.some((prefix) => head.startsWith(prefix));
}

const RULE_LINE = /^\s*[─-]{4,}\s*$/;

export function stripPromptPreamble(text: string): string {

	const lines = text
		.replace(/\r\n/g, "\n")
		.replace(/^\s*\n+/, "")
		.split("\n");
	if (!/^\s*[─-]{3,}.*Inline Markers/i.test(lines[0] ?? "")) return text;
	for (let index = 1; index < lines.length; index += 1) {
		if (RULE_LINE.test(lines[index]))
			return lines
				.slice(index + 1)
				.join("\n")
				.trim();
	}
	return text;
}

export function cleanUserText(text: string): string {
	const cleaned = stripPromptPreamble(stripAnsi(text)).trim();
	if (!cleaned || isInjectedText(cleaned)) return "";
	return cleaned;
}

export function cleanAssistantText(text: string): string {
	return stripAnsi(text).trim();
}

export function oneLine(text: string, cap: number): string {
	const flat = text.replace(/\s+/g, " ").trim();
	return flat.length > cap ? `${flat.slice(0, cap)}…` : flat;
}

export function summarize(text: string, cap = 80): string {
	return oneLine(cleanUserText(text) || text, cap);
}

export function argumentsText(value: unknown): string {
	if (typeof value === "string") return value;
	if (value === undefined || value === null) return "";
	try {
		return JSON.stringify(value);
	} catch {
		return "";
	}
}

export function textFromContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (!block || typeof block !== "object") continue;
		const item = block as { type?: unknown; text?: unknown };
		if (item.type === "text" && typeof item.text === "string") parts.push(item.text);
	}
	return parts.join("\n");
}

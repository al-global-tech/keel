const INJECTED_PROMPT_PREFIXES = [
	"# AGENTS.md instructions",
	"<user_instructions>",
	"<environment_context>",
	"<INSTRUCTIONS>",
	"<skills_instructions>",
	"<system-reminder>",
	"<world_state>",
	"<multi_agent_",
	"<user_query>",
] as const;

const PREAMBLE_HEAD = /^\s*[─—-]{3,}.*Inline Markers/i;

const RULE_LINE = /^\s*[─-]{4,}\s*$/;

export function isInjectedPromptText(text: string): boolean {
	const head = text.trimStart();
	return INJECTED_PROMPT_PREFIXES.some((prefix) => head.startsWith(prefix));
}

export function isInjectedPromptPreambleHead(text: string): boolean {
	const firstLine =
		text
			.replace(/\r\n/g, "\n")
			.replace(/^\s*\n+/, "")
			.split("\n")[0] ?? "";
	return PREAMBLE_HEAD.test(firstLine);
}

export function stripInjectedPromptPreamble(text: string): string {

	const lines = text
		.replace(/\r\n/g, "\n")
		.replace(/^\s*\n+/, "")
		.split("\n");
	if (!PREAMBLE_HEAD.test(lines[0] ?? "")) return text;
	for (let index = 1; index < lines.length; index += 1) {
		if (RULE_LINE.test(lines[index])) {
			return lines
				.slice(index + 1)
				.join("\n")
				.trim();
		}
	}
	return text;
}

export function cleanTranscriptUserText(text: string): string {
	const stripped = stripInjectedBriefing(stripInjectedSkillBlocks(stripInjectedPromptPreamble(text)));

	const candidate = stripped === text ? text : stripped.trim();
	if (!candidate.trim() || isInjectedPromptText(candidate)) return "";
	return candidate;
}

export function stripInjectedSkillBlocks(text: string): string {
	const lines = text.replace(/\r\n/g, "\n").split("\n");
	const marker = lines.findIndex((line) => /^\s*\[User Prompt\]\s*$/.test(line));
	if (marker <= 0 || !lines.slice(0, marker).some((line) => /^\s*\[Skill:/.test(line))) return text;
	return lines
		.slice(marker + 1)
		.join("\n")
		.replace(/^\s*\n+/, "");
}

export function stripInjectedBriefing(text: string): string {
	const lines = text.replace(/\r\n/g, "\n").split("\n");
	const head = lines.findIndex((line) => /^\s*\[Parallel (?:runs|claims)\]/.test(line));
	if (head < 0) return text;

	const tail = lines.slice(head + 1).filter((line) => line.trim());
	if (tail.some((line) => !/^\s*-\s/.test(line))) return text;
	if (head === 0) return "";
	return lines.slice(0, head).join("\n").replace(/\s+$/, "");
}

export function cleanTranscriptSessionName(name: string | undefined | null): string | undefined {
	const trimmed = name?.trim();
	if (!trimmed || isInjectedPromptPreambleHead(trimmed)) return undefined;
	return trimmed;
}

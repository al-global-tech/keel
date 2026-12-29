import { estimateTokens } from "@earendil-works/pi-coding-agent";
import { appendConstraints } from "../platform-constraints.js";
import { DEFAULT_PROMPT_TEMPLATE, PROMPT_TOKENS, renderPromptTemplate } from "../prompt-composer.js";
import { appendBotExecutionSections } from "./execution-system-prompt.js";

export const BOT_PROMPT_SECTIONS = [...PROMPT_TOKENS, "execution", "memory"] as const;

export type BotPromptSection = (typeof BOT_PROMPT_SECTIONS)[number];

export const DEFAULT_BOT_PROMPT_SECTIONS_WITH_GLOBAL: readonly BotPromptSection[] = [
	"soul",
	"context",
	"tools",
	"skills",
	"cwd",
	"append",
	"execution",
	"memory",
];

export const DEFAULT_BOT_PROMPT_SECTIONS_WITHOUT_GLOBAL: readonly BotPromptSection[] = [
	"tools",
	"skills",
	"cwd",
	"memory",
];

export function isBotPromptSection(value: string): value is BotPromptSection {
	return (BOT_PROMPT_SECTIONS as readonly string[]).includes(value);
}

export function resolveBotPromptSections(bot: {
	promptSections?: readonly string[];
	useGlobalPrompt?: boolean;
}): BotPromptSection[] {
	if (Array.isArray(bot.promptSections)) {
		const valid: BotPromptSection[] = [];
		for (const item of bot.promptSections) {
			if (isBotPromptSection(item) && !valid.includes(item)) valid.push(item);
		}
		return valid;
	}
	return bot.useGlobalPrompt === false
		? [...DEFAULT_BOT_PROMPT_SECTIONS_WITHOUT_GLOBAL]
		: [...DEFAULT_BOT_PROMPT_SECTIONS_WITH_GLOBAL];
}

export interface BotPromptSectionPreview {
	id: BotPromptSection;
	enabled: boolean;
	text: string;
	tokens: number;
}

export interface ComposeBotSystemPromptInput {

	sectionTexts: Record<string, string>;

	promptOverrides?: Record<string, string>;

	botSystemPrompt?: string;

	executionInstructions?: string;

	memoryBlock?: string;

	constraints?: readonly string[];

	selectedSections: readonly BotPromptSection[];
}

export interface ComposeBotSystemPromptResult {
	full: string;
	sections: BotPromptSectionPreview[];
	selectedSections: BotPromptSection[];
	totalTokens: number;
}

function estimateSectionTokens(text: string): number {
	const trimmed = text.trim();
	if (!trimmed) return 0;
	try {
		return estimateTokens({ role: "user", content: trimmed, timestamp: 0 } as never);
	} catch {
		return Math.ceil(trimmed.length / 4);
	}
}

export function composeBotSystemPrompt(input: ComposeBotSystemPromptInput): ComposeBotSystemPromptResult {
	const selectedSet = new Set<BotPromptSection>(input.selectedSections);
	const useSoul = selectedSet.has("soul");
	const disabledTokens = new Set<string>(PROMPT_TOKENS.filter((t) => !selectedSet.has(t)));

	const effectiveOverrides =
		input.promptOverrides && useSoul
			? input.promptOverrides
			: input.promptOverrides
				? Object.fromEntries(
						Object.entries(input.promptOverrides).filter(([k]) => selectedSet.has(k as BotPromptSection)),
					)
				: undefined;

	const envRendered = renderPromptTemplate(
		DEFAULT_PROMPT_TEMPLATE,
		input.sectionTexts,
		effectiveOverrides,
		disabledTokens,
	);
	const withConstraints = input.constraints ? appendConstraints(envRendered, input.constraints) : envRendered;

	const botPrompt = input.botSystemPrompt?.trim() ?? "";
	const execText = selectedSet.has("execution") ? (input.executionInstructions?.trim() ?? "") : "";
	const memText = selectedSet.has("memory") ? (input.memoryBlock?.trim() ?? "") : "";

	let full: string;
	if (!useSoul) {

		const base = [botPrompt, withConstraints.trim()].filter(Boolean).join("\n\n");
		full = appendBotExecutionSections(base, {
			bot: {},
			instructions: execText,
			memoryBlock: memText,
		});
	} else {
		full = appendBotExecutionSections(withConstraints, {
			bot: { systemPrompt: botPrompt },
			instructions: execText,
			memoryBlock: memText,
		});
	}

	const sections: BotPromptSectionPreview[] = BOT_PROMPT_SECTIONS.map((id) => {
		let text = "";
		if (id === "execution") {
			text = input.executionInstructions?.trim() ?? "";
		} else if (id === "memory") {
			text = input.memoryBlock?.trim() ?? "";
		} else {
			const ov = effectiveOverrides?.[id]?.trim();
			text = ov || (input.sectionTexts[id]?.trim() ?? "");
		}
		return {
			id,
			enabled: selectedSet.has(id),
			text,
			tokens: estimateSectionTokens(text),
		};
	});

	return {
		full: full.trim(),
		sections,
		selectedSections: [...selectedSet],
		totalTokens: estimateSectionTokens(full),
	};
}

import type { ThinkingLevel } from "../shared/protocol.js";
import { isQuickAskModel } from "./quick-ask-settings.js";

export const BOT_DRAFT_PROMPT_MAX = 8000;

export const BOT_DRAFT_DEFAULT_PROMPT = [
	"请根据以下需求为我设计并起草一个智能体（Bot）：",
	"{{request}}",
	"",
	'调用 agent_bot 工具（op="draft"）生成智能体草案',
].join("\n");

export interface BotDraftSettings {
	botDraftModel: string | null;
	botDraftThinking: ThinkingLevel;
	botDraftPrompt: string;
}

export const BOT_DRAFT_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh"] as const;
const THINKING = new Set<string>(BOT_DRAFT_THINKING_LEVELS);

export function normalizeBotDraftSettings(value: Partial<Record<keyof BotDraftSettings, unknown>>): BotDraftSettings {
	const model = typeof value.botDraftModel === "string" ? value.botDraftModel.trim() : null;
	const prompt = typeof value.botDraftPrompt === "string" ? value.botDraftPrompt.slice(0, BOT_DRAFT_PROMPT_MAX) : "";
	return {
		botDraftModel: isQuickAskModel(model) ? model : null,
		botDraftThinking: THINKING.has(String(value.botDraftThinking)) ? (value.botDraftThinking as ThinkingLevel) : "off",
		botDraftPrompt: prompt,
	};
}

export function mergeBotDraftSettings(
	current: Partial<Record<keyof BotDraftSettings, unknown>>,
	patch: Partial<Record<keyof BotDraftSettings, unknown>>,
): BotDraftSettings {
	const defined = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
	return normalizeBotDraftSettings({ ...current, ...defined });
}

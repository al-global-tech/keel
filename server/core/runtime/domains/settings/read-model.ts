import type { ClientSettings } from "../../settings-schema.js";
import {
	normalizeBgCleanupMinutes,
	normalizeCodemodeInlineBudget,
	normalizeCodemodeMode,
	normalizeCompactionPreviewTurns,
	normalizeDisabledPluginTools,
	normalizeKeepRecentMessages,
	normalizeQueueMode,
	normalizeRetryMaxAttempts,
	normalizeSkillList,
	normalizeSkillsCatalogBudget,
	normalizeSkillsCatalogMaxDesc,
	normalizeSkillsFullTextMaxBytes,
	normalizeSkillsMaxFileBytes,
	normalizeSubagentAutoWakeMaxTurns,
	normalizeToolWatchdogTimeoutMs,
} from "../../settings-normalize.js";
import { normalizeUiLayout } from "../../ui-layout.js";

export interface SettingsPromptNormalizers {
	normalizePromptOverrides(overrides?: Record<string, string> | null): Record<string, string>;
	normalizePromptDisabled(
		stored?: { promptDisabled?: string[]; _promptPluginDevConfigured?: boolean } | null,
	): string[];
}

export type SettingsViewKey =
	| "promptOverrides"
	| "promptDisabled"
	| "disabledPluginTools"
	| "keepRecentMessages"
	| "compactionPreviewTurns"
	| "toolWatchdogTimeoutMs"
	| "bgAutoCleanupMin"
	| "retryMaxAttempts"
	| "subagentAutoWakeMaxTurns"
	| "skillsFullText"
	| "skillsMaxFileBytes"
	| "skillsFullTextMaxBytes"
	| "skillsCatalogMaxDesc"
	| "skillsCatalogBudget"
	| "codemodeMode"
	| "codemodeInlineBudget"
	| "steeringMode"
	| "followUpMode"
	| "uiLayout";

export type SettingsView = Required<Pick<ClientSettings, SettingsViewKey>>;

export interface SettingsViewInput {

	current: Partial<ClientSettings>;

	patches?: readonly (Partial<ClientSettings> | null | undefined)[] | null;

	prompt: SettingsPromptNormalizers;
}

export function buildSettingsView(input: SettingsViewInput): SettingsView {
	const current = input.current ?? {};
	const patches = input.patches ?? [];
	const pick = <T>(key: keyof ClientSettings, coerce: (value: unknown) => T | undefined): T | undefined =>
		lastAccepted(key, coerce, current, patches);
	return {
		promptOverrides: input.prompt.normalizePromptOverrides(pick("promptOverrides", asStringRecord)),
		promptDisabled: input.prompt.normalizePromptDisabled({
			promptDisabled: pick("promptDisabled", asStringList),
			_promptPluginDevConfigured: pick("_promptPluginDevConfigured", asBoolean),
		}),
		disabledPluginTools: normalizeDisabledPluginTools(pick("disabledPluginTools", asStringList)),
		keepRecentMessages: normalizeKeepRecentMessages(pick("keepRecentMessages", asNumber)),
		compactionPreviewTurns: normalizeCompactionPreviewTurns(pick("compactionPreviewTurns", asNumber)),
		toolWatchdogTimeoutMs: normalizeToolWatchdogTimeoutMs(pick("toolWatchdogTimeoutMs", asNumber)),
		bgAutoCleanupMin: normalizeBgCleanupMinutes(pick("bgAutoCleanupMin", asNumber)),
		retryMaxAttempts: normalizeRetryMaxAttempts(pick("retryMaxAttempts", asNumber)),
		subagentAutoWakeMaxTurns: normalizeSubagentAutoWakeMaxTurns(pick("subagentAutoWakeMaxTurns", asNumber)),
		skillsFullText: normalizeSkillList(pick("skillsFullText", asStringList)),
		skillsMaxFileBytes: normalizeSkillsMaxFileBytes(pick("skillsMaxFileBytes", asNumber)),
		skillsFullTextMaxBytes: normalizeSkillsFullTextMaxBytes(pick("skillsFullTextMaxBytes", asNumber)),
		skillsCatalogMaxDesc: normalizeSkillsCatalogMaxDesc(pick("skillsCatalogMaxDesc", asNumber)),
		skillsCatalogBudget: normalizeSkillsCatalogBudget(pick("skillsCatalogBudget", asNumber)),
		codemodeMode: normalizeCodemodeMode(pick("codemodeMode", asString)),
		codemodeInlineBudget: normalizeCodemodeInlineBudget(pick("codemodeInlineBudget", asNumber)),
		steeringMode: normalizeQueueMode(pick("steeringMode", asString)),
		followUpMode: normalizeQueueMode(pick("followUpMode", asString)),
		uiLayout: normalizeUiLayout(pick("uiLayout", asRecord)),
	};
}

function lastAccepted<T>(
	key: keyof ClientSettings,
	coerce: (value: unknown) => T | undefined,
	current: Partial<ClientSettings>,
	patches: readonly (Partial<ClientSettings> | null | undefined)[],
): T | undefined {
	let resolved = coerce(current[key]);
	for (const patch of patches) {
		if (!patch || !Object.hasOwn(patch, key)) continue;
		const value: unknown = patch[key];
		if (value === undefined) continue;
		const accepted = coerce(value);
		if (accepted === undefined) continue;
		resolved = accepted;
	}
	return resolved;
}

function asNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
	return typeof value === "boolean" ? value : undefined;
}

function asStringList(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const items = value.filter((item): item is string => typeof item === "string");
	return items.length === value.length ? items : undefined;
}

function asStringRecord(value: unknown): Record<string, string> | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
	const out: Record<string, string> = {};
	for (const [key, item] of Object.entries(value)) {
		if (typeof item !== "string") return undefined;
		out[key] = item;
	}
	return out;
}

function asRecord(value: unknown): object | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
	return value;
}

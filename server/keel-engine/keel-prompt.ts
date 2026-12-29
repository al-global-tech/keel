import {
	BUILTIN_SOUL,
	DEFAULT_PROMPT_DISABLED,
	DEFAULT_PROMPT_TEMPLATE,
	buildToolsSchemaText,
	renderPromptTemplate,
	resolveSectionTexts,
} from "../prompt-composer.js";
import type { ContextFileEntry, SkillSummaryEntry } from "../../keel-engine/src/index.js";
import type { ToolPolicy, ToolRegistry } from "../../keel-engine/src/index.js";

export interface KeelPromptSettings {
	readonly toolLazyLoading?: boolean;
	readonly toolOnDemandTools?: readonly string[];
	readonly codemodeMode?: string;
	readonly promptMode?: string;
	readonly customSystemPrompt?: string;
	readonly promptTemplate?: string;
	readonly promptDisabled?: readonly string[];
	readonly promptOverrides?: Record<string, string>;
	readonly disabledSkills?: readonly string[];
}

export interface PromptToolSnapshot {
	readonly name: string;
	readonly description?: string;
	readonly parameters?: unknown;
}

export interface KeelPromptContext {
	readonly systemPromptFile?: string;
	readonly appendFiles: readonly string[];
	readonly contextFiles: readonly ContextFileEntry[];
}

export interface KeelPromptState {
	readonly promptSourceDefaults: Record<string, string>;
	readonly effectiveSystemPrompt: string;
	readonly toolsSchema: string;
}

export function collectPromptToolSnapshot(input: {
	readonly registry?: ToolRegistry;
	readonly policy: ToolPolicy;
	readonly fallback: readonly PromptToolSnapshot[];
}): { readonly known: readonly PromptToolSnapshot[]; readonly active: readonly PromptToolSnapshot[] } {
	if (!input.registry) {
		const disabled = new Set(input.policy.disabled ?? []);
		const onDemand = new Set(input.policy.onDemand ?? []);
		const active = input.fallback.filter((tool) => {
			if (disabled.has(tool.name)) return false;
			if (input.policy.codemodeOnly && tool.name !== "codemode" && tool.name !== "tool_search") return false;
			if (onDemand.has(tool.name)) return false;
			return true;
		});
		return { known: input.fallback, active };
	}
	const registry = input.registry;
	const known = registry.listAll().map((tool) => ({
		name: tool.name,
		description: tool.description,
		parameters: tool.parameters,
	}));
	try {
		const resolved = registry.resolveActive(input.policy);
		return {
			known,
			active: resolved.schemas.map((tool) => ({
				name: tool.name,
				description: tool.description,
				parameters: tool.parameters,
			})),
		};
	} catch {

		return { known, active: [] };
	}
}

export function buildKeelPrompt(input: {
	readonly settings: KeelPromptSettings;
	readonly cwd: string;

	readonly disabledTools?: readonly string[];
	readonly tools: { readonly known: readonly PromptToolSnapshot[]; readonly active: readonly PromptToolSnapshot[] };
	readonly context: KeelPromptContext;
	readonly skills: readonly SkillSummaryEntry[];
}): KeelPromptState {
	const s = input.settings;
	const toolSnippets: Record<string, string> = {};
	for (const tool of input.tools.known) {
		if (tool.description?.trim()) toolSnippets[tool.name] = tool.description.trim();
	}

	const lazyOn = Boolean(s.toolLazyLoading);
	const disabledSet = new Set(input.disabledTools ?? []);
	const catalogTools = lazyOn ? (s.toolOnDemandTools ?? []).filter((name) => !disabledSet.has(name)) : undefined;

	const promptSourceDefaults = resolveSectionTexts({
		cwd: input.cwd,
		systemPromptFile: input.context.systemPromptFile,
		builtinSoul: BUILTIN_SOUL,
		selectedTools: input.tools.active.map((tool) => tool.name),
		...(lazyOn ? { lazy: true, catalogTools } : {}),
		toolSnippets,
		appendFiles: [...input.context.appendFiles],
		markersGuidance: "",
		contextFiles: input.context.contextFiles.map((file) => ({ path: file.path, content: file.content })),
		skills: input.skills.map((skill) => ({
			name: skill.name,
			description: skill.description,
			filePath: skill.filePath,
		})),
	});

	const template = s.promptTemplate?.trim() ? s.promptTemplate : DEFAULT_PROMPT_TEMPLATE;
	const disabledTokens = s.promptDisabled !== undefined ? [...s.promptDisabled] : [...DEFAULT_PROMPT_DISABLED];
	const custom = s.customSystemPrompt?.trim() ?? "";

	let effectiveSystemPrompt: string;
	if (s.promptMode === "replace" && custom) {
		effectiveSystemPrompt = custom;
	} else {
		const rendered = renderPromptTemplate(template, promptSourceDefaults, s.promptOverrides, disabledTokens)
			.replace(/\n{3,}/g, "\n\n")
			.trim();
		effectiveSystemPrompt = custom ? `${rendered}\n\n${custom}` : rendered;
	}

	return {
		promptSourceDefaults,
		effectiveSystemPrompt,
		toolsSchema: buildToolsSchemaText(input.tools.active.map((tool) => ({ ...tool }))),
	};
}

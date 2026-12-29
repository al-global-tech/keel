import type { ToolInfoPort, ToolInfoRaw } from "./core/runtime/contracts/session.js";
import type { UiToolPromptOverride } from "../shared/protocol.js";
import { effectiveToolPrompt, toolPromptOverrideOf } from "./tool-prompt-overrides.js";
import { normalizeToolInfo } from "./tool-info.js";

export interface CoreToolInfoAdapterOptions {

	toolPromptOverrides(): Record<string, UiToolPromptOverride> | undefined;
}

export function createCoreToolInfoAdapter(options: CoreToolInfoAdapterOptions): ToolInfoPort {
	const overrideOf = (name: string): UiToolPromptOverride | null =>
		toolPromptOverrideOf(options.toolPromptOverrides(), name) ?? null;

	return {
		promptOverrideOf: overrideOf,

		presentInfo(input: { name: string; base?: ToolInfoRaw; override: UiToolPromptOverride | null; active: boolean }) {
			if (!input.base) return normalizeToolInfo(input.name, undefined);
			const base = input.base as { description?: string; promptSnippet?: string; promptGuidelines?: string[] };

			const effective = effectiveToolPrompt(base, input.override);
			return normalizeToolInfo(input.name, {
				...base,
				description: effective.description,
				promptSnippet: effective.promptSnippet,
				promptGuidelines: effective.promptGuidelines,
				active: input.active,
			});
		},
	};
}

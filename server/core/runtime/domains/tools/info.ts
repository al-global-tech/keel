import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type {
	ToolInfoPort,
	ToolInfoRaw,
	ToolInfoPayload,
	ToolInventory,
	ToolPromptPayload,
} from "../../contracts/session.js";
import type { ServerMessage, UiToolPromptOverride } from "../../../../../shared/protocol.js";

export interface ToolInfoHandlersOptions {

	inventory(): ToolInventory | undefined;

	port?: () => ToolInfoPort | undefined;
	emit(msg: ServerMessage): void;
}

export interface ToolInfoHandlers {
	getToolInfo(name: string): void;
	getToolPrompt(name: string): void;
}

export function createToolInfoHandlers(options: ToolInfoHandlersOptions): ToolInfoHandlers {
	const port = (what: string): ToolInfoPort => {
		const target = options.port?.();
		if (!target) throw new CoreEngineNotReadyError(what);
		return target;
	};

	return {
		getToolInfo(name: string): void {

			const target = port("getToolInfo");
			let base: ToolInfoRaw | undefined;
			let override: UiToolPromptOverride | null = null;
			let active = false;
			try {
				const inventory = options.inventory();
				const found = inventory?.getAllTools().find((tool) => tool.name === name);
				if (found && inventory) {
					const definition = inventory.getToolDefinition(name);

					base = { ...found, ...(definition?.promptSnippet ? { promptSnippet: definition.promptSnippet } : {}) };
					active = inventory.getActiveToolNames().includes(name);
					override = target.promptOverrideOf(name);
				}
			} catch {}
			options.emit({ type: "tool_info", ...target.presentInfo({ name, base, override, active }) });
		},

		getToolPrompt(name: string): void {
			const target = port("getToolPrompt");
			let found: { description?: string; promptSnippet?: string; promptGuidelines?: string[] } | undefined;
			try {
				const definition = options.inventory()?.getToolDefinition(name);
				if (definition) {

					found = {
						...(typeof definition.description === "string" ? { description: definition.description } : {}),
						...(typeof definition.promptSnippet === "string" ? { promptSnippet: definition.promptSnippet } : {}),
						...(Array.isArray(definition.promptGuidelines)
							? { promptGuidelines: definition.promptGuidelines as string[] }
							: {}),
					};
				}
			} catch {}

			const override = target.promptOverrideOf(name);
			const payload: ToolPromptPayload = {
				name,
				found: Boolean(found),
				...(found?.description ? { defaultDescription: found.description } : {}),
				...(found?.promptSnippet ? { defaultPromptSnippet: found.promptSnippet } : {}),
				...(found?.promptGuidelines ? { defaultPromptGuidelines: found.promptGuidelines } : {}),
				...(override ? { override } : {}),
			};
			options.emit({ type: "tool_prompt", ...payload });
		},
	};
}

export type { ToolInfoPayload };

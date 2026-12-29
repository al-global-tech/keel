import type { AgentSession, ToolDefinition, ToolInfo } from "@earendil-works/pi-coding-agent";
import type { ToolDefinitionView, ToolInventory, ToolSummaryView } from "../../contracts/session.js";

export type ToolInspectHost = Pick<AgentSession, "getAllTools" | "getActiveToolNames"> &
	Partial<Pick<AgentSession, "getToolDefinition">>;

function summaryOf(tool: ToolInfo): ToolSummaryView {
	return {
		name: tool.name,
		...(tool.namespace ? { namespace: { name: tool.namespace.name } } : {}),
		...(typeof tool.exposure === "string" ? { exposure: tool.exposure } : {}),
		description: tool.description,
		parameters: tool.parameters,
		promptGuidelines: tool.promptGuidelines,
		sourceInfo: tool.sourceInfo,
	};
}

function definitionOf(def: ToolDefinition): ToolDefinitionView {
	return {
		description: def.description,
		promptSnippet: def.promptSnippet,
		promptGuidelines: def.promptGuidelines,
	};
}

export function createToolInventory(host: ToolInspectHost): ToolInventory {
	return {
		getAllTools: () => host.getAllTools().map(summaryOf),
		getToolDefinition: (name: string): ToolDefinitionView | undefined => {
			const def = host.getToolDefinition?.(name);
			return def ? definitionOf(def) : undefined;
		},
		getActiveToolNames: () => host.getActiveToolNames(),
	};
}

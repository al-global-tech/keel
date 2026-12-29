import type { PluginAgentTool } from "../../contracts/plugin.js";
import { pluginToolToDefinition } from "../../agent-formatters.js";
import { normalizeDisabledPluginTools } from "../../settings-normalize.js";
import { presetAllowsPluginTools } from "../../../../../shared/tool-catalog.js";

export interface PluginAgentToolFilter {

	tools: readonly PluginAgentTool[];

	preset?: string;

	disabledPluginTools?: unknown;

	disabledPlugins?: readonly string[];
}

export function enabledPluginAgentToolDefs(filter: PluginAgentToolFilter): unknown[] {
	if (!presetAllowsPluginTools(filter.preset)) return [];
	const off = new Set(normalizeDisabledPluginTools(filter.disabledPluginTools));
	const disabledPlugins = new Set(filter.disabledPlugins ?? []);
	return filter.tools
		.filter((tool) => {
			if (tool.pluginId && disabledPlugins.has(tool.pluginId)) return false;
			return !off.has(tool.name);
		})
		.map((tool) => pluginToolToDefinition(tool));
}

export function pluginAgentToolNames(defs: readonly unknown[]): ReadonlySet<string> {
	const names = new Set<string>();
	for (const def of defs) {
		const name = (def as { name?: unknown }).name;
		if (typeof name === "string" && name) names.add(name);
	}
	return names;
}

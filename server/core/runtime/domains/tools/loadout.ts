import {
	ALL_AGENT_TOOL_ENTRIES,
	effectiveDisabledAgentTools,
	isToolSupportedOnPlatform,
} from "../../../../../shared/tool-catalog.js";
import { resolveActiveToolNames } from "./gating.js";

export interface ToolLoadoutInput {

	switches: Parameters<typeof effectiveDisabledAgentTools>[0];

	loaded?: readonly string[];

	onDemand?: readonly string[];

	platformSupported?: (name: string) => boolean;

	disabled?: readonly string[];
}

export interface ToolLoadout {

	tools: string[];

	disabled: string[];

	skippedByPlatform: string[];
}

export function resolveToolLoadout(input: ToolLoadoutInput): ToolLoadout {
	const platformSupported = input.platformSupported ?? isToolSupportedOnPlatform;
	const loaded = input.loaded ?? [];
	const onDemand = input.onDemand ?? [];
	const catalog: string[] = [];
	const skippedByPlatform: string[] = [];
	const seen = new Set<string>();
	for (const entry of ALL_AGENT_TOOL_ENTRIES) {
		if (seen.has(entry.name)) continue;
		seen.add(entry.name);
		catalog.push(entry.name);
		if (!platformSupported(entry.name)) skippedByPlatform.push(entry.name);
	}
	const disabled: string[] = [];
	const disabledSeen = new Set<string>();
	const pushDisabled = (name: string): void => {
		if (disabledSeen.has(name)) return;
		disabledSeen.add(name);
		disabled.push(name);
	};
	for (const name of input.disabled ?? effectiveDisabledAgentTools(input.switches)) pushDisabled(name);
	const loadedSet = new Set(loaded);
	for (const name of onDemand) {
		if (!loadedSet.has(name)) pushDisabled(name);
	}
	const tools = resolveActiveToolNames({ catalog, disabled, onDemand, loaded, platformSupported });
	return { tools, disabled, skippedByPlatform };
}

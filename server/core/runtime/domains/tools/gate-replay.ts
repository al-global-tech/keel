import type { ClientSettings } from "../../settings-schema.js";
import {
	applyAgentToolsGating,
	filterToolsByPreset,
	lazyLoadingDisabledTools,
	type ActiveToolSet,
} from "../../../../../shared/tool-catalog.js";
import { isNeverLazyTool, LOAD_TOOLS_TOOL_NAME } from "../../tool-names.js";
import { isToolDefinitelyNonReadOnly } from "../../plan-mode.js";
import { lazyEffectiveOf, lazyOnDemandOf, loadedLazyToolsOf, markLazyToolsLoaded } from "./lazy-state.js";
import { DEFAULT_AGENT_PRESET, presetGateDisabledTools } from "./presets.js";

export interface ToolGateReplayInput {
	session: ActiveToolSet;
	settings?: ClientSettings;

	preset?: string;
	planMode?: boolean;
	delegateMode?: boolean;

	hasTranscript?: boolean;

	allowedTools?: readonly string[];
}

export interface ToolGateReplayResult {

	active: string[];

	lazy: boolean;

	onDemand: string[];

	loaded: string[];
}

export function replayToolGate(input: ToolGateReplayInput): ToolGateReplayResult {
	const session = input.session;
	const preset = input.preset ?? input.settings?.defaultAgentPreset ?? DEFAULT_AGENT_PRESET;
	const disabled = presetGateDisabledTools({
		settings: input.settings,
		planMode: input.planMode,
		delegateMode: input.delegateMode,
	});
	const lazy = lazyEffectiveOf(input.settings);
	const onDemand = lazyOnDemandOf(input.settings);
	let loaded: ReadonlySet<string> = new Set<string>();
	if (lazy) {
		loaded = loadedLazyToolsOf(session, input.hasTranscript ? session.getActiveToolNames() : [], onDemand);

		const all = session.getAllTools().map((tool) => tool.name);
		for (const name of lazyLoadingDisabledTools(all, loaded, undefined, onDemand)) disabled.push(name);
	} else {
		disabled.push(LOAD_TOOLS_TOOL_NAME);
	}
	if (input.planMode) {
		const getToolDefinition = (session as { getToolDefinition?: (name: string) => unknown }).getToolDefinition;
		if (typeof getToolDefinition === "function") {
			const trustedReadOnlyTools = input.settings?.trustedReadOnlyTools?.length
				? new Set(input.settings.trustedReadOnlyTools)
				: undefined;
			const trustedReadOnlyPlugins = input.settings?.trustedReadOnlyPlugins?.length
				? new Set(input.settings.trustedReadOnlyPlugins)
				: undefined;
			for (const tool of session.getAllTools()) {
				const def = getToolDefinition.call(session, tool.name);
				if (
					isToolDefinitelyNonReadOnly(tool.name, {
						toolDef: def,
						trustedReadOnlyTools,
						trustedReadOnlyPlugins,
					})
				) {
					disabled.push(tool.name);
				}
			}
		}
	}
	const activeSet = new Set(session.getActiveToolNames());
	const disabledSet = new Set(disabled);

	const activeDeferredMcp = input.hasTranscript
		? filterToolsByPreset(
				session
					.getAllTools()
					.filter((t) => {
						const ns = t.namespace?.name;
						const exp = t.exposure ?? "codemode";
						return (
							typeof ns === "string" &&
							ns.startsWith("mcp__") &&
							exp === "deferred" &&
							activeSet.has(t.name) &&
							!disabledSet.has(t.name)
						);
					})
					.map((t) => t.name),
				preset,
			)
		: [];
	applyAgentToolsGating(session, disabled, preset, {
		forceActive: [...(lazy && preset !== "ask" ? [LOAD_TOOLS_TOOL_NAME, ...loaded] : []), ...activeDeferredMcp],
	});
	if (input.allowedTools) {
		const allowed = new Set(input.allowedTools);
		const whitelisted = session
			.getAllTools()
			.map((tool) => tool.name)
			.filter((name) => allowed.has(name));
		session.setActiveToolsByName(whitelisted);
	}
	return { active: session.getActiveToolNames(), lazy, onDemand, loaded: [...loaded] };
}

export interface AutoActivateLazyToolInput extends ToolGateReplayInput {

	toolName: string;

	deferReplay?: boolean;
}

export function autoActivateLazyTool(input: AutoActivateLazyToolInput): boolean {
	const name = input.toolName;
	if (!name || isNeverLazyTool(name)) return false;
	if (input.allowedTools && !input.allowedTools.includes(name)) return false;
	if (!lazyEffectiveOf(input.settings)) return false;
	const onDemand = lazyOnDemandOf(input.settings);
	if (!onDemand.includes(name)) return false;
	const session = input.session;
	const all = session.getAllTools().map((tool) => tool.name);
	if (!all.includes(name)) return false;
	const loaded = loadedLazyToolsOf(session, input.hasTranscript ? session.getActiveToolNames() : [], onDemand);
	if (loaded.has(name)) return false;
	const preset = input.preset ?? input.settings?.defaultAgentPreset ?? DEFAULT_AGENT_PRESET;
	if (!filterToolsByPreset([name], preset).includes(name)) return false;
	const disabled = new Set(
		presetGateDisabledTools({
			settings: input.settings,
			planMode: input.planMode,
			delegateMode: input.delegateMode,
		}),
	);
	if (disabled.has(name)) return false;
	markLazyToolsLoaded(session, [name]);
	if (!input.deferReplay) replayToolGate(input);
	return true;
}

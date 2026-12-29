import {
	AGENT_TOOL_CATALOG,
	CORE_TOOL_CATALOG,
	LAZY_CORE_TOOL_NAMES,
	LOAD_TOOLS_TOOL_NAME,
} from "../../shared/tool-catalog.js";
import type { UiPluginInfo } from "../../shared/protocol.js";
import type { MessageKey } from "./i18n/catalog";

export const NEVER_LAZY_NAMES = new Set<string>([...LAZY_CORE_TOOL_NAMES, LOAD_TOOLS_TOOL_NAME]);

export type UnifiedToolKind = "core" | "builtin" | "plugin" | "orphan";

export interface UnifiedToolItem {
	name: string;
	kind: UnifiedToolKind;
	group: string;
	pluginId?: string;
	pluginName?: string;
	description?: string;
	neverLazy: boolean;
	defaultOn?: boolean;
	descKey?: string;
	platform?: "win32" | "posix";
}

export type ToolFlowState = "resident" | "lazy" | "off";

export interface ToolFlowCategory {
	id: string;
	titleKeys: MessageKey[];
	subKey: MessageKey;
	items: UnifiedToolItem[];
}

export function buildToolInventory(args: {
	plugins?: Pick<UiPluginInfo, "id" | "name" | "agentTools">[] | null;
	selections?: readonly string[] | null;
}): {
	items: UnifiedToolItem[];
	byName: Map<string, UnifiedToolItem>;
	pluginIdOf: (name: string) => string | undefined;
} {
	const plugins = args.plugins ?? [];
	const pluginIdOf = new Map<string, string>();
	const pluginNameOf = new Map<string, string>();
	const pluginDescOf = new Map<string, string>();
	for (const p of plugins) {
		for (const t of p.agentTools ?? []) {
			if (!t?.name) continue;
			if (!pluginIdOf.has(t.name)) {
				pluginIdOf.set(t.name, p.id);
				pluginNameOf.set(t.name, p.name ?? p.id);
				if (t.description) pluginDescOf.set(t.name, t.description);
			}
		}
	}
	const builtinNames = new Set<string>([
		...AGENT_TOOL_CATALOG.map((e) => e.name),
		...CORE_TOOL_CATALOG.map((c) => c.name),
	]);
	const selections = args.selections ?? [];
	const orphanNames = selections.filter((n) => !builtinNames.has(n) && !pluginIdOf.has(n));

	const items: UnifiedToolItem[] = [];
	const push = (name: string, kind: UnifiedToolKind, group: string, extra?: Partial<UnifiedToolItem>) => {
		items.push({ name, kind, group, neverLazy: NEVER_LAZY_NAMES.has(name), ...extra });
	};
	for (const e of AGENT_TOOL_CATALOG) {
		push(e.name, "builtin", e.group, { defaultOn: e.defaultOn, descKey: e.descKey });
	}
	for (const c of CORE_TOOL_CATALOG) {
		push(c.name, "core", c.group, { defaultOn: c.defaultOn, descKey: c.descKey, platform: c.platform });
	}
	for (const name of [...pluginIdOf.keys()].sort((a, b) => a.localeCompare(b))) {
		if (builtinNames.has(name)) continue;
		push(name, "plugin", "plugin", {
			pluginId: pluginIdOf.get(name),
			pluginName: pluginNameOf.get(name),
			description: pluginDescOf.get(name),
		});
	}
	for (const name of orphanNames) {
		if (items.some((i) => i.name === name)) continue;
		push(name, "orphan", "orphan");
	}
	const byName = new Map(items.map((i) => [i.name, i]));
	return { items, byName, pluginIdOf: (n: string) => pluginIdOf.get(n) };
}

export function buildOnDemandOptions(args: {
	plugins?: Pick<UiPluginInfo, "id" | "name" | "agentTools">[] | null;
	selections?: readonly string[] | null;
}): UnifiedToolItem[] {
	return buildToolInventory(args).items;
}

export function filterByPlatform(items: UnifiedToolItem[], isWindows: boolean): UnifiedToolItem[] {
	return items.filter((i) => {
		if (!i.platform) return true;
		if (i.platform === "win32") return isWindows;
		return !isWindows;
	});
}

export function getFlowState(
	name: string,
	args: {
		disabled: ReadonlySet<string>;
		disabledPlugin: ReadonlySet<string>;
		onDemand: ReadonlySet<string>;
		masterOn: boolean;
	},
): ToolFlowState {
	if (args.disabled.has(name) || args.disabledPlugin.has(name)) return "off";
	if (args.masterOn && args.onDemand.has(name) && !NEVER_LAZY_NAMES.has(name)) return "lazy";
	return "resident";
}

export const FLOW_STATE_ORDER: ToolFlowState[] = ["resident", "lazy", "off"];

export function nextFlowState(cur: ToolFlowState, opts?: { masterOn?: boolean; neverLazy?: boolean }): ToolFlowState {

	const skipLazy = opts?.masterOn === false || opts?.neverLazy === true;
	if (cur === "resident") return skipLazy ? "off" : "lazy";
	if (cur === "lazy") return "off";
	return "resident";
}

export function applyFlowState(
	name: string,
	next: ToolFlowState,
	args: {
		disabled: ReadonlySet<string>;
		disabledPlugin: ReadonlySet<string>;
		onDemand: ReadonlySet<string>;
		isPlugin: boolean;
		autoMaster?: boolean;
	},
): { disabled: string[]; disabledPlugin: string[]; onDemand: string[]; needMasterOn: boolean } {
	const disabled = new Set(args.disabled);
	const disabledPlugin = new Set(args.disabledPlugin);
	const onDemand = new Set(args.onDemand);
	let needMasterOn = false;
	if (next === "resident") {
		disabled.delete(name);
		disabledPlugin.delete(name);
		onDemand.delete(name);
	} else if (next === "lazy") {
		disabled.delete(name);
		disabledPlugin.delete(name);
		onDemand.add(name);
		needMasterOn = true;
	} else {

		if (args.isPlugin) disabledPlugin.add(name);
		else disabled.add(name);
		onDemand.delete(name);
	}
	return { disabled: [...disabled], disabledPlugin: [...disabledPlugin], onDemand: [...onDemand], needMasterOn };
}

export function buildFlowCategories(items: UnifiedToolItem[], opts?: { isWindows?: boolean }): ToolFlowCategory[] {
	const list = opts?.isWindows === undefined ? items : filterByPlatform(items, !!opts.isWindows);
	const byGroup = (g: string) => list.filter((i) => i.group === g);
	const cats: ToolFlowCategory[] = [
		{
			id: "core",
			titleKeys: ["toolsSectionCore"],
			subKey: "toolFlowCategoryCoreSub",
			items: [...byGroup("core")],
		},
		{
			id: "terminal",
			titleKeys: ["toolsSectionTerminal", "toolsSectionSubagent"],
			subKey: "toolFlowCategoryTerminalSub",
			items: [...byGroup("terminal"), ...byGroup("subagent")],
		},
		{
			id: "other",
			titleKeys: ["toolsSectionOther"],
			subKey: "toolFlowCategoryOtherSub",
			items: [...byGroup("other")],
		},
		{
			id: "plugin",
			titleKeys: ["toolsSectionPlugin"],
			subKey: "toolFlowCategoryPluginSub",
			items: [...byGroup("plugin")],
		},
		{
			id: "orphan",
			titleKeys: ["toolFlowCategoryOrphan"],
			subKey: "toolFlowCategoryOrphanSub",
			items: [...byGroup("orphan")],
		},
	];
	return cats.filter((c) => c.items.length > 0);
}

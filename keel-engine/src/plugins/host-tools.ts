import type { PluginContext, PluginDef } from "../kernel/types.js";
import type { ToolDef, ToolExecContext, ToolExposure, ToolResult } from "../runtime/tool-registry.js";

export interface HostToolEntry {
	readonly name: string;
	readonly description: string;
	readonly parameters?: Record<string, unknown>;
	readonly namespace?: string;
	readonly exposure?: ToolExposure;
	readonly promptGuideline?: string;
	run(args: Record<string, unknown>, ctx: ToolExecContext): Promise<ToolResult>;
}

export interface HostToolSource {

	readonly plugin: PluginDef;

	sync(entries: readonly HostToolEntry[]): void;
}

function toToolDef(entry: HostToolEntry): ToolDef {
	return {
		name: entry.name,
		...(entry.namespace ? { namespace: entry.namespace } : {}),
		description: entry.description,
		parameters: entry.parameters ?? { type: "object", properties: {} },
		...(entry.exposure ? { defaultExposure: entry.exposure } : {}),
		...(entry.promptGuideline ? { promptGuideline: entry.promptGuideline } : {}),
		execute: (args, execCtx) => entry.run(args, execCtx),
	};
}

export function createHostToolSource(getEntries: () => readonly HostToolEntry[]): HostToolSource {
	let ctxRef: PluginContext | null = null;
	const registered = new Map<string, { entry: HostToolEntry; cleanup: () => void }>();

	const sync = (entries: readonly HostToolEntry[]): void => {
		const ctx = ctxRef;
		if (!ctx) return;
		const registry = ctx.get("tools");

		const next = new Map<string, HostToolEntry>();
		for (const entry of entries) {

			if (!entry.name.trim() || next.has(entry.name)) continue;
			next.set(entry.name, entry);
		}

		for (const [name, row] of [...registered]) {
			if (next.get(name) === row.entry) continue;
			registered.delete(name);
			row.cleanup();
		}
		for (const [name, entry] of next) {
			if (registered.has(name) || registry.get(name)) continue;
			registered.set(name, { entry, cleanup: registry.register(toToolDef(entry)) });
		}
	};

	const plugin: PluginDef = {
		id: "host-tools",
		description: "Host-provided tools (web UI built-ins, plugins, project MCP) as a ToolSource",
		requires: ["tools"],
		apply(ctx) {
			ctxRef = ctx;
			ctx.effect(() => {
				for (const row of registered.values()) row.cleanup();
				registered.clear();
				ctxRef = null;
			});
			sync(getEntries());
		},
	};

	return { plugin, sync };
}

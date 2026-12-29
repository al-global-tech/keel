import type { PluginDef } from "../kernel/types.js";
import { textResult } from "../runtime/tool-registry.js";

export interface ModeGateDenialInput {
	readonly toolName: string;
	readonly args: Record<string, unknown>;
}

export interface ModeGateOptions {

	readonly id: string;
	readonly description?: string;

	readonly denial: (call: ModeGateDenialInput) => string | null;
}

export interface ModeGate {

	readonly plugin: PluginDef;
	setEnabled(enabled: boolean): void;
	isEnabled(): boolean;
}

export function createModeGate(options: ModeGateOptions): ModeGate {
	let enabled = false;

	const plugin: PluginDef = {
		id: options.id,
		description: options.description ?? "Mode gate: deny tool calls the host policy rejects while the mode is on",
		requires: ["tools"],
		apply(ctx) {
			ctx.effect(
				ctx.get("tools").use(async (call, next) => {
					if (!enabled) return next();
					const reason = options.denial({ toolName: call.tool.name, args: call.args });
					if (reason === null) return next();
					return textResult(reason, true);
				}),
			);
		},
	};

	return {
		plugin,
		setEnabled(next: boolean) {
			enabled = next;
		},
		isEnabled: () => enabled,
	};
}

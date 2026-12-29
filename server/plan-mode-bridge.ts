import { buildPlanModePrompt, planModeDenial } from "./core/runtime/plan-mode.js";

export interface HostPlanModePolicy {

	readonly denial: (toolName: string, args: Record<string, unknown>) => string | null;

	readonly prompt: (mode: "append" | "replace", custom: string) => string;
}

export const hostPlanModePolicy: HostPlanModePolicy = {
	denial: (toolName, args) => planModeDenial(toolName, args)?.reason ?? null,
	prompt: (mode, custom) => buildPlanModePrompt(mode, custom),
};

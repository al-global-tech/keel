import type { ModeGate, ModeGateDenialInput } from "./mode-gate.js";
import { createModeGate } from "./mode-gate.js";

export type PlanModeDenialInput = ModeGateDenialInput;
export type PlanModeGate = ModeGate;

export interface PlanModeGateOptions {

	readonly denial: (call: PlanModeDenialInput) => string | null;
}

export function createPlanModeGate(options: PlanModeGateOptions): PlanModeGate {
	return createModeGate({
		id: "plan-gate",
		description: "Plan-mode gate: deny non-read-only tool calls while the mode is on",
		denial: options.denial,
	});
}

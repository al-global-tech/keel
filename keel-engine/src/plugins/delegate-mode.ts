import type { ModeGate, ModeGateDenialInput } from "./mode-gate.js";
import { createModeGate } from "./mode-gate.js";

export type DelegateModeDenialInput = ModeGateDenialInput;
export type DelegateModeGate = ModeGate;

export interface DelegateModeGateOptions {

	readonly denial: (call: DelegateModeDenialInput) => string | null;
}

export function createDelegateModeGate(options: DelegateModeGateOptions): DelegateModeGate {
	return createModeGate({
		id: "delegate-gate",
		description: "Delegate-mode gate: deny calls that must go through the executor conversation",
		denial: options.denial,
	});
}

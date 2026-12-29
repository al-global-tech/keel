import { DELEGATION_SYSTEM_PROMPT, delegationDenial } from "./core/runtime/delegate-mode.js";

export interface HostDelegatePolicy {

	readonly denial: (toolName: string, args: Record<string, unknown>) => string | null;

	readonly prompt: () => string;
}

export const hostDelegatePolicy: HostDelegatePolicy = {
	denial: (toolName, args) => delegationDenial(toolName, args)?.reason ?? null,
	prompt: () => DELEGATION_SYSTEM_PROMPT,
};

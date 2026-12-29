import { deriveEngineCapabilities, type EngineCapabilitySurface, type EngineGate } from "../engine-capabilities.js";
import type { AgentEngineCapabilities } from "../../shared/protocol.js";

const KEEL_TRAITS: Omit<EngineCapabilitySurface, "tools" | "services" | "backends"> = {
	gates: [],

	promptReferences: true,
	switchableCwd: true,
	transcriptFork: true,
	ephemeralSessions: true,
	deliveryModes: ["run", "steer", "queue", "reject"],
};

export interface KeelCapabilityInput {

	readonly gates?: readonly EngineGate[];

	readonly tools: readonly string[];

	readonly services: readonly string[];

	readonly backends?: EngineCapabilitySurface["backends"];
}

export function keelCapabilitySurface(input: KeelCapabilityInput): EngineCapabilitySurface {
	return {
		...KEEL_TRAITS,
		backends: input.backends ?? ["local"],
		gates: input.gates ?? KEEL_TRAITS.gates,
		tools: input.tools,
		services: input.services,
	};
}

export function deriveKeelCapabilities(input: KeelCapabilityInput): AgentEngineCapabilities {
	return deriveEngineCapabilities(keelCapabilitySurface(input));
}

export function keelFallbackCapabilities(): AgentEngineCapabilities {
	return deriveKeelCapabilities({ tools: [], services: [] });
}

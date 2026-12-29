import type { AgentEngineCapabilities } from "../../../shared/protocol-contracts.js";

export const DEFAULT_PI_CAPABILITIES: Readonly<AgentEngineCapabilities> = Object.freeze({
	remoteSsh: true,
	sandboxes: true,
	workspaceRoots: true,
	conversationRef: true,
	pageRef: true,
	presentFiles: true,
	planMode: true,
	delegateMode: true,
	subagents: true,
	toolPromptOverride: true,
	softCap: true,
	treeFork: true,
	messageEdit: true,
	messageDelete: true,
	steer: true,
	ephemeralChat: true,
});

export const DEFAULT_UNIVERSAL_CAPABILITIES: Readonly<AgentEngineCapabilities> = Object.freeze({
	remoteSsh: false,
	sandboxes: false,
	workspaceRoots: false,
	conversationRef: false,
	pageRef: true,
	presentFiles: false,
	planMode: false,
	delegateMode: false,
	subagents: true,
	toolPromptOverride: false,
	softCap: false,
	treeFork: false,
	messageEdit: false,
	messageDelete: true,
	steer: false,
	ephemeralChat: true,
});

export const DEFAULT_DURABLE_CAPABILITIES: Readonly<AgentEngineCapabilities> = Object.freeze({
	remoteSsh: false,
	sandboxes: false,
	workspaceRoots: true,
	conversationRef: true,
	pageRef: true,
	presentFiles: true,
	planMode: false,
	delegateMode: false,
	subagents: true,
	toolPromptOverride: false,
	softCap: false,
	treeFork: true,
	messageEdit: true,
	messageDelete: true,
	steer: true,
	ephemeralChat: true,
});

export type EngineBackendKind = "local" | "ssh" | "sandbox";

export type EngineDeliveryMode = "run" | "steer" | "queue" | "reject";

export type EngineGate = "plan" | "delegate";

export interface EngineCapabilitySurface {
	readonly tools: readonly string[];
	readonly services: readonly string[];
	readonly backends: readonly EngineBackendKind[];
	readonly gates: readonly EngineGate[];

	readonly promptReferences: boolean;

	readonly switchableCwd: boolean;

	readonly transcriptFork: boolean;

	readonly ephemeralSessions: boolean;
	readonly deliveryModes: readonly EngineDeliveryMode[];
}

type CapabilityRule = (surface: EngineCapabilitySurface) => boolean;

const CAPABILITY_RULES: Readonly<Record<keyof AgentEngineCapabilities, CapabilityRule>> = {
	remoteSsh: (s) => s.backends.includes("ssh"),
	sandboxes: (s) => s.backends.includes("sandbox"),
	workspaceRoots: (s) => s.switchableCwd,
	conversationRef: (s) => s.promptReferences,
	pageRef: (s) => s.promptReferences,
	presentFiles: (s) => s.tools.includes("present_files"),

	planMode: (s) => s.tools.includes("plan_update") && s.gates.includes("plan"),
	delegateMode: (s) => s.gates.includes("delegate"),

	subagents: (s) => s.tools.includes("spawn_subagent"),
	toolPromptOverride: (s) => s.services.includes("promptComposer"),
	softCap: (s) => s.services.includes("compactor"),
	treeFork: (s) => s.transcriptFork,
	messageEdit: (s) => s.transcriptFork,

	messageDelete: (s) => s.transcriptFork,
	steer: (s) => s.deliveryModes.includes("steer"),
	ephemeralChat: (s) => s.ephemeralSessions,
};

export const ENGINE_CAPABILITY_NAMES = Object.keys(CAPABILITY_RULES) as ReadonlyArray<keyof AgentEngineCapabilities>;

export function deriveEngineCapabilities(surface: EngineCapabilitySurface): AgentEngineCapabilities {
	const flags: Record<string, boolean> = {};
	for (const name of ENGINE_CAPABILITY_NAMES) flags[name] = CAPABILITY_RULES[name](surface);
	return flags as unknown as AgentEngineCapabilities;
}

export function resolveEngineCapabilities(
	caps?: Partial<AgentEngineCapabilities> | null,
	base: AgentEngineCapabilities = DEFAULT_UNIVERSAL_CAPABILITIES,
): AgentEngineCapabilities {
	return {
		...base,
		...caps,
	};
}

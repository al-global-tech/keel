import type { ServiceKey } from "./kernel/types.js";

export type PortChannel = "service" | "constructor" | "event";

export type KeelPortId =
	| "modelTransport"
	| "executionBackend"
	| "toolSource"
	| "promptSlot"
	| "middleware"
	| "transcriptStore"
	| "eventSink"
	| "clockId";

export interface PortDescriptor {
	readonly id: KeelPortId;

	readonly docName: string;

	readonly contracts: readonly string[];
	readonly channel: PortChannel;

	readonly serviceKeys: readonly ServiceKey[];

	readonly implementedIn: readonly string[];
}

export const KEEL_PORTS: readonly PortDescriptor[] = [
	{
		id: "modelTransport",
		docName: "ModelTransport",
		contracts: ["ModelTransport"],
		channel: "service",
		serviceKeys: ["transport"],
		implementedIn: ["transport/pi-ai-transport.ts"],
	},
	{
		id: "executionBackend",
		docName: "ExecutionBackend",
		contracts: ["ExecutionBackend", "PathGuard"],
		channel: "service",
		serviceKeys: ["execBackend"],
		implementedIn: ["backends/local.ts"],
	},
	{
		id: "toolSource",
		docName: "ToolSource",
		contracts: ["ToolRegistry"],
		channel: "service",
		serviceKeys: ["tools"],
		implementedIn: ["runtime/tool-registry.ts", "plugins/host-tools.ts"],
	},
	{
		id: "promptSlot",
		docName: "PromptSlot",
		contracts: ["PromptComposer"],
		channel: "service",
		serviceKeys: ["promptComposer"],
		implementedIn: ["runtime/prompt-composer.ts"],
	},
	{
		id: "middleware",
		docName: "Middleware",
		contracts: ["ToolRegistry"],
		channel: "service",
		serviceKeys: ["tools"],
		implementedIn: ["plugins/plan-mode.ts", "plugins/fs-tools.ts"],
	},
	{
		id: "transcriptStore",
		docName: "TranscriptStore",
		contracts: ["Transcript"],
		channel: "constructor",
		serviceKeys: [],
		implementedIn: ["runtime/transcript.ts"],
	},
	{
		id: "eventSink",
		docName: "EventSink",
		contracts: ["TurnEvent"],
		channel: "event",
		serviceKeys: [],
		implementedIn: ["runtime/turn-loop.ts", "runtime/session.ts"],
	},
	{
		id: "clockId",
		docName: "Clock / Id",
		contracts: ["Clock", "IdFactory"],
		channel: "constructor",
		serviceKeys: [],
		implementedIn: ["runtime/clock.ts"],
	},
];

export const INTERNAL_SERVICES: readonly { readonly key: ServiceKey; readonly why: string }[] = [
	{
		key: "compactor",
		why: "宿主提供的压缩策略，只被 session 内部调用；它自己的模型调用仍走 ModelTransport，所以不另开通道",
	},
];

export function claimedServiceKeys(ports: readonly PortDescriptor[] = KEEL_PORTS): readonly ServiceKey[] {
	return [...new Set(ports.flatMap((port) => port.serviceKeys))].sort();
}

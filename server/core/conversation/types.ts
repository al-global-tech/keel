export const SCHEMA_VERSION = 1 as const;

export type EngineId = string;

export const LIMITS = {
	toolResultChars: 4000,
	messages: 4000,
	transcriptBytes: 64 * 1024 * 1024,

	handoffChars: 32_000,
} as const;

export type Block =
	| { type: "text"; text: string; truncated?: boolean }
	| { type: "thinking"; thinking: string }
	| { type: "toolCall"; id: string; name: string; argumentsText?: string }

	| { type: "toolResult"; callId: string; isError?: boolean }
	| { type: "image"; dataUrl?: string; mimeType?: string }
	| { type: "notice"; text: string; level?: "info" | "warn" }
	| { type: "custom"; customType: string; data: unknown }

	| { type: string; raw?: unknown; [k: string]: unknown };

export interface MessageRecord {
	id: string;
	role: "user" | "assistant" | "tool" | "system";

	at: number;
	blocks: Block[];
	toolCallId?: string;
	model?: string;
	provider?: string;

	extensions?: Record<string, unknown>;
}

export interface OriginStamp {
	engine: EngineId;
	sessionId: string;
	path?: string;
	importedAt: number;

	fingerprint: string;
}

export interface DroppedCount {
	thinking: number;
	toolCalls: number;
	toolResults: number;
	images: number;
}

export function emptyDropped(): DroppedCount {
	return { thinking: 0, toolCalls: 0, toolResults: 0, images: 0 };
}

export type ConversionMode = "restore" | "synthesize" | "handoff";

export type ConversionReason =
	"no-sink" | "verify-failed" | "cwd-missing" | "window" | "engine-unavailable" | "no-bundled-transcript";

export interface MigrationReceipt {
	id: string;
	at: number;
	from: EngineId;
	to: EngineId;
	mode: ConversionMode;
	targetSessionId?: string;
	targetPath?: string;
	coverage: "complete" | "condensed";
	dropped: DroppedCount;
	messages: number;
	bytes: number;

	reason?: ConversionReason;
}

export interface ConversationProvenance {

	engine: EngineId;

	driverSessionId?: string;
	origin?: OriginStamp;
	migrations?: MigrationReceipt[];
}

export interface ConversationRecord {
	schemaVersion: typeof SCHEMA_VERSION;
	id: string;
	title: string;

	scope: string;

	cwd: string;
	createdAt: number;
	updatedAt: number;
	pinned?: boolean;
	messages: MessageRecord[];
	provenance: ConversationProvenance;
	extensions?: Record<string, unknown>;
}

export interface ConversationSummary {
	id: string;
	title: string;
	scope: string;
	cwd: string;
	engine: EngineId;
	updatedAt: number;
	createdAt: number;
	pinned?: boolean;
	messages: number;
}

export interface SourceSessionMeta {
	engine: EngineId;

	externalId: string;
	title: string;
	cwd: string;
	createdAt: number;
	updatedAt: number;
	sourcePath: string;
}

export interface EngineCapability {
	id: EngineId;

	native: boolean;
	blocks: Partial<Record<"thinking" | "toolCall" | "toolResult" | "image", boolean>>;
	maxPromptBytes?: number;
}

export interface SinkPlan {
	engine: EngineId;

	targetPath: string;

	targetSessionId: string;
	mode: Exclude<ConversionMode, "handoff">;
	dropped: DroppedCount;
	messages: number;
	approxBytes: number;
	warnings: string[];
}

export interface SinkReceipt {
	engine: EngineId;
	targetPath: string;
	targetSessionId: string;
	bytes: number;
	messages: number;
	dropped: DroppedCount;
}

export type VerifyOutcome = { ok: true } | { ok: false; reason: "verify-failed"; detail?: string };

export interface ConvertPreview {
	id: string;
	target: EngineId;
	mode: ConversionMode;
	reason?: ConversionReason;
	targetPath?: string;
	targetSessionId?: string;
	dropped: DroppedCount;
	messages: number;
	approxBytes: number;
	warnings: string[];
}

export interface ConvertResult {
	id: string;
	target: EngineId;

	outcome: "converted" | "refused";
	mode?: ConversionMode;
	receipt?: MigrationReceipt;

	handoffContext?: string;

	reason?: string;
}

export interface Refusal {
	reason: string;
}

export interface HostDump {

	ports: Record<string, string>;
	engines: { id: EngineId; source: boolean; sink: boolean }[];
}

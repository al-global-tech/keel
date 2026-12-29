import type { PromptAttachment, UiMessage } from "../../../../shared/protocol.js";
import type { ConversationAgentProfile } from "./agent-profile.js";

export type ConversationDeliveryKind = "progress" | "interaction" | "result";
export type ConversationDeliveryProgressMode = "silent" | "milestones" | "streaming";
export type ConversationDeliveryStage = "heartbeat" | "tool" | "delta" | "question" | "final";

export interface ConversationDeliveryProgressPolicy {
	mode: ConversationDeliveryProgressMode;

	heartbeatMs?: number;

	minIntervalMs?: number;
}

export interface ConversationDeliverySpec {

	channel: string;

	target: unknown;

	followSession?: boolean;
	progress?: ConversationDeliveryProgressPolicy;
}

export interface ConversationDeliveryPayload {
	kind: ConversationDeliveryKind;
	conversationId: string;
	sessionFile?: string;
	runId: string;

	source: "plugin" | "external";

	stage?: ConversationDeliveryStage;
	text: string;
	stopReason?: "stop" | "toolUse" | "error" | "aborted";
	errorMessage?: string;
	toolName?: string;
	at: number;
}

export interface PluginChatRequest {
	independent?: boolean;
	attachments?: PromptAttachment[];
	text: string;
	accountId?: string;
	cwd?: string;

	conversationId?: string;

	sessionId?: string;

	title?: string;

	model?: string;
	thinkingLevel?: string;

	agentProfile?: ConversationAgentProfile | null;

	delivery?: ConversationDeliverySpec;
}

export interface PluginNewChatRequest {
	accountId?: string;
	cwd?: string;
	title?: string;
	model?: string;
	thinkingLevel?: string;

	agentProfile?: ConversationAgentProfile | null;
}

export interface PluginConversationQuery {
	clientId?: string;
	fallback?: "latest-non-subagent";
}

export interface PluginConversationSnapshot {
	clientId: string;
	conversationId: string;
	isSubagent: boolean;
	sessionId?: string;
	sessionFile?: string;
	sessionDir?: string;
	title: string;
	model?: string;

	engine?: string;
	at: number;
	isStreaming: boolean;
	messages: UiMessage[];
	streamingMessage: UiMessage | null;
	stats: {
		totalMessages: number;
		tokens: { input: number; output: number; total: number };
		cost: number;
	};
}

export interface PluginToolEvent {
	phase: "start" | "end";
	toolName: string;
	conversationId: string;
	toolCallId?: string;
	durationMs?: number;
	isError?: boolean;
}

export interface PluginRunEvent {
	sessionId?: string;

	sessionFile?: string;
	type:
		| "run_start"
		| "run_end"
		| "turn_start"
		| "turn_end"
		| "turn_first_token"
		| "message"
		| "message_delta"
		| "tool_start"
		| "tool_end"
		| "approval_request";
	conversationId?: string;
	clientId?: string;

	controllerId?: string;
	runId?: string;
	at: number;
	task?: string;
	message?: UiMessage;

	delta?: string;

	text?: string;
	toolCallId?: string;
	toolName?: string;
	argsText?: string;
	resultText?: string;
	durationMs?: number;
	isError?: boolean;

	reason?: string;

	stopReason?: string;

	errorMessage?: string;
}

export interface PluginAgentTool {
	pluginId?: string;
	name: string;
	label?: string;
	description: string;
	promptSnippet?: string;
	promptGuidelines?: string[];
	parameters?: Record<string, unknown>;
	namespace?: { name: string; description?: string; instructions?: string };
	exposure?: "direct" | "model-only" | "codemode" | "deferred" | "hidden";

	readOnly?: boolean | ((params: Record<string, unknown>) => boolean);

	readOnlyHint?: boolean;
	execute(
		toolCallId: string,
		params: Record<string, unknown>,
		signal?: AbortSignal,
		onUpdate?: (partial: unknown) => void,
	): Promise<unknown>;
}

export type QuickAskConversationSource = Extract<
	import("../../../../shared/protocol.js").QuickAskContextSource,
	{ kind: "conversation" }
>;

export interface QuickAskConversationSnapshot {
	name: string;
	path?: string;
	cwd?: string;
	messages: { role: "user" | "assistant"; content: string }[];
}

export interface PluginToolSyncPort {

	syncIntoSession(
		session: unknown,
		defs: readonly unknown[],
		prevNames: ReadonlySet<string>,
	): ReadonlySet<string> | null;
}

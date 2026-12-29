import type { PromptAttachment, AgentEngineCapabilities, SlashCommandInfo } from "../../shared/protocol.js";
import { DEFAULT_UNIVERSAL_CAPABILITIES } from "../engine-capabilities.js";
import { turnCostOf, type CostBasis, type TurnCostInput, type TurnCostResult } from "./turn-cost.js";
import type { InternalMcpToolDef } from "./internal-mcp.js";
import { THINKING_LEVELS } from "../../shared/thinking-levels.js";

export interface AgentCapabilities {
	supportsTreeFork?: boolean;
	supportsHistoryEdit?: boolean;
	supportsToolPromptOverride?: boolean;
	supportsModelSwitch?: boolean;
	supportsThinkingLevels?: boolean;
	supportsAskUser?: boolean;
	nativeAskUser?: boolean;
	supportsSubagents?: boolean;

	supportsSteering?: boolean;

	steerPreempts?: boolean;
	mcpTransport?: "http" | "stdio" | "none";

	inProcessTools?: boolean;
}

export type SteerOutcome = "injected" | "idle" | "unsupported";

export type AgentSessionReplayOutcome = "replayed" | "skipped" | "failed";

export interface InternalMcpEndpoint {
	url: string;
	token: string;
}

export interface AgentTurnUsage {
	inputTokens?: number;
	outputTokens?: number;
	cacheReadTokens?: number;
	cacheWriteTokens?: number;

	costUSD?: number;

	costBasis?: CostBasis;
	contextTokens?: number;
	contextWindow?: number;
}

export interface AgentTurnMeta {
	usage?: AgentTurnUsage;
	model?: string;

	costUSD?: number;
	contextTokens?: number;
	contextWindow?: number;
}

export interface AgentSubagentState {
	state: string;
	stopReason?: string;
	error?: { code?: number; message?: string };
}

export interface AgentSubagentInfo {

	sessionId: string;

	parentSessionId: string;
	title?: string;
	description?: string;
	cwd?: string | null;
	state?: AgentSubagentState;

	capabilities?: { cancel?: boolean };

	replaying?: boolean;
}

export interface AgentSubagentMessage {
	messageId?: string;
	senderSessionId?: string;
	recipientSessionId?: string;
	senderMessageId?: string;
	recipientMessageId?: string;
	content: unknown[];
	replaying?: boolean;
}

export interface AgentSubagentSink {
	onState(info: AgentSubagentInfo): void;
	onTextDelta(delta: string): void;
	onThinkingDelta(delta: string): void;
	onToolStart(callId: string, toolName: string, args: Record<string, unknown>): void;
	onToolArgs?(callId: string, args: Record<string, unknown>): void;
	onToolUpdate?(callId: string, outputDelta: string): void;
	onToolEnd(callId: string, result: { output?: string; error?: string }): void;
	onMessage?(message: AgentSubagentMessage): void;

	onSubagentSpawned?(info: AgentSubagentInfo): AgentSubagentSink | undefined;
}

export interface AgentCompactionUpdate {
	compactionId: string;
	status: string;
	summary?: string;
	error?: string;
}

export interface AgentCompactionSummaryChunk {
	compactionId: string;
	text: string;
}

export interface AgentRetryInfo {
	attempt: number;
	maxRetries: number;
	delayMs: number;
	errorMessage: string;
}

export interface AgentEventSink {
	onSessionStarted?(sessionId: string): void;
	onTextDelta(delta: string): void;

	onThinkingDelta(delta: string): void;

	onToolStart(callId: string, toolName: string, args: Record<string, unknown>): void;

	onToolArgs?(callId: string, args: Record<string, unknown>): void;

	onToolUpdate?(callId: string, outputDelta: string): void;

	onToolEnd(callId: string, result: { output?: string; error?: string }): void;

	onAskUserQuestions?(
		questions: import("../../shared/protocol.js").UiQuestion[],
		signal: AbortSignal,
	): Promise<import("../pending-question.js").QuestionResult>;

	onTurnComplete(meta?: AgentTurnMeta): void;

	onUsageUpdate?(usage: Pick<AgentTurnUsage, "contextTokens" | "contextWindow">): void;

	onRetry?(info: AgentRetryInfo): void;

	onCompactionUpdate?(update: AgentCompactionUpdate): void;

	onCompactionSummaryChunk?(chunk: AgentCompactionSummaryChunk): void;

	onPlanUpdate?(steps: import("../../shared/protocol.js").PlanStep[]): void;

	onPlanMarkdownUpdate?(markdown: string | null): void;

	onError(err: Error | string): void;

	onSubagentSpawned?(info: AgentSubagentInfo): AgentSubagentSink | undefined;

	onSubagentMessage?(message: AgentSubagentMessage): void;

	onSubagentReset?(): void;

	onSubagentClosed?(reason: "abort" | "dispose" | "connection-lost" | "superseded"): void;

	supportsApproval?: boolean;

	onApprovalRequest?(
		requestId: string,
		toolName: string,
		params: Record<string, unknown>,
		options?: { suggestions?: unknown[]; subagentSessionId?: string; subagentTitle?: string },
	): void;
}

export interface DriverModelInfo {
	id: string;
	name: string;
	provider?: string;
	reasoning?: boolean;
	vision?: boolean;
	input?: readonly string[];
	supportedThinkingLevels?: readonly string[];
	defaultThinkingLevel?: string;
	contextWindow?: number;
	contextWindowSource?: "discovered" | "override" | "unknown";
	discoverySource?: "discovered" | "override" | "cache" | "builtin";
}

export abstract class BaseAgentDriver {
	abstract readonly id: string;
	abstract readonly name: string;
	abstract readonly capabilities: AgentCapabilities;

	readonly maxInlineImageBytes?: number;

	readonly supportsApprovalEdit?: boolean;

	readonly engineId?: string;

	normalizeModelId?(modelId: string): string;

	readonly builtinModels?: ReadonlyArray<{ id: string; name: string }>;

	protected cwd: string;

	constructor(cwd: string) {
		this.cwd = cwd;
	}

	setCwd(cwd: string): void {
		this.cwd = cwd;
	}

	abstract sendPrompt(prompt: string, attachments: PromptAttachment[] | undefined, sink: AgentEventSink): Promise<void>;

	abstract abort(): Promise<void>;

	async cancelSubagent?(_sessionId: string): Promise<boolean> {
		return false;
	}

	liveSubagentSessionIds?(): string[];

	async replaySession?(_sessionId: string, _sink: AgentEventSink): Promise<AgentSessionReplayOutcome> {
		return "failed";
	}

	abstract createSession(): Promise<string>;

	abstract resumeSession(sessionId: string, opts?: { strict?: boolean }): Promise<void>;

	async steer(_prompt: string, _attachments?: PromptAttachment[]): Promise<SteerOutcome> {
		return "unsupported";
	}

	get steerPreempts(): boolean {
		return this.capabilities.steerPreempts ?? false;
	}

	async forkSession?(_sessionId: string, _atEntryId?: number): Promise<string> {
		return "";
	}

	async listModels?(_forceRefresh?: boolean): Promise<DriverModelInfo[]> {
		return [];
	}

	async setModel?(_modelId: string): Promise<void> {}

	setThinkingLevel?(_level: string): void {}

	setSystemPromptAppendix?(_appendix: string): void {}

	setPlanMode?(_enabled: boolean): void {}

	setDelegateMode?(_enabled: boolean): void {}

	setInternalMcp?(_endpoint: InternalMcpEndpoint | null): void;

	setInternalTools?(_tools: readonly InternalMcpToolDef[] | null): void;

	getSupportedThinkingLevels?(_modelId?: string): string[] {
		return [...THINKING_LEVELS];
	}

	getEngineCapabilities(): AgentEngineCapabilities {
		return {
			...DEFAULT_UNIVERSAL_CAPABILITIES,
			treeFork: this.capabilities.supportsTreeFork ?? false,
			messageEdit: this.capabilities.supportsHistoryEdit ?? false,
			toolPromptOverride: this.capabilities.supportsToolPromptOverride ?? false,
			subagents: this.capabilities.supportsSubagents ?? DEFAULT_UNIVERSAL_CAPABILITIES.subagents,
			steer: this.capabilities.supportsSteering ?? DEFAULT_UNIVERSAL_CAPABILITIES.steer,
		};
	}

	computeTurnCost(input: TurnCostInput): TurnCostResult {
		return turnCostOf(input);
	}

	abstract dispose(): Promise<void> | void;

	async getSlashCommands?(): Promise<SlashCommandInfo[]> {
		return [];
	}

	async execSlashCommand?(
		_name: string,
		_args: string,
		_context?: {
			emitNotice?: (level: "info" | "warning" | "error", text: string, textEn?: string) => void;
			sink?: AgentEventSink;
		},
	): Promise<boolean> {
		return false;
	}

	async getSkills?(): Promise<Array<{ name: string; description: string; filePath?: string }>> {
		return [];
	}

	getPromptPreview?(): {
		promptSourceDefaults: Record<string, string>;
		effectiveSystemPrompt: string;
		toolsSchema: string;
	} | null;

	applySettingsSnapshot?(settings: Record<string, unknown>): void;

	permissionModeOptions?(): string[];

	currentPermissionMode?(): string;

	setPermissionMode?(_mode: string): void;

	async respondApproval(
		_requestId: string,
		_decision: "approve" | "edit" | "deny",
		_editedParams?: Record<string, unknown>,
		_reason?: string,
	): Promise<boolean> {
		return false;
	}

	handlesNativeSlashCommand?(name: string): boolean;

	consumeSlashCommandsChanged?(): boolean;
}

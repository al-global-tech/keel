import type {
	AgentEngineCapabilities,
	PlanState,
	QueuedPromptItem,
	SandboxInfo,
	UiMessage,
	UiModelInfo,
	UiState,
	UiToolApproval,
	WorktreeInfo,
} from "../../../../shared/protocol.js";
import type { SnapshotAgentPresetView } from "./presets.js";

export type SnapshotLight = Omit<UiState, "messages">;

export interface SnapshotProduct {
	conversationId: string;
	rev: number;

	contentKey: string;
	light: SnapshotLight;
	messages: UiMessage[];

	ids: readonly string[];
}

export type SnapshotSinkHandle = unknown;

export interface SnapshotDeliveryOptions {
	force?: boolean;
	since?: number;
	sink?: SnapshotSinkHandle;

	cacheOnly?: boolean;
}

export interface SnapshotEnvView {
	clientId: string;
	cwd: string;
	workspaceRoots?: readonly string[];
	homeDir?: string;
	desktopDir?: string;
	settingsVersion: number;
	piConfigured: boolean;
	piAgentInstalled: boolean;
	capabilities?: AgentEngineCapabilities;

	sandbox?: SandboxInfo | null;
	worktree?: WorktreeInfo | null;
}

export interface ConversationRetry {
	attempt: number;
	maxAttempts: number;
	delayMs: number;
	errorMessage: string;
}

export interface SnapshotConversationView {
	conversationId: string;
	sessionId: string;

	engine?: string;
	sessionFile?: string;

	isEphemeral?: boolean;

	stats?: UiState["stats"];
	messages: readonly UiMessage[];
	streamingMessage: UiMessage | null;
	isStreaming: boolean;
	model: UiModelInfo | null;
	thinkingLevel: string;
	availableThinkingLevels: readonly string[];
	tools: readonly string[];
	steering: readonly string[];
	followUp: readonly string[];
	queueEntries?: { steering: QueuedPromptItem[]; followUp: QueuedPromptItem[] };
	errorMessage?: string;

	retry?: ConversationRetry | null;

	agentPreset?: SnapshotAgentPresetView | null;
	permission?: string | null;

	plan?: PlanState | null;
	planMode?: boolean;
	delegateMode?: boolean;
	delegateConvId?: string | null;
	draft?: import("../composer-drafts.js").ComposerDraftValue | null;
	pendingApprovals?: UiToolApproval[];
	pendingQuestion?: import("../../../../shared/protocol.js").UiPendingQuestion | null;

	actionSuggestions?: import("../../../../shared/protocol.js").UiActionSuggestion[] | null;

	compaction?: { reason: string; startedAt: number } | null;

	turnTiming?: { startedAt: number; finishedAt?: number } | null;
	bot?: { id: string; name: string } | null;
	nativeCli?: import("../../../../shared/protocol.js").NativeCliConversation;
}

export interface SnapshotView {
	env: SnapshotEnvView;
	conversation: SnapshotConversationView | null;
}

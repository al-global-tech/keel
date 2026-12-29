import type { SandboxInfo, UiState, WorktreeInfo } from "../../../../../shared/protocol.js";
import type { SessionKey } from "../../../../../shared/session.js";
import type {
	SnapshotConversationView,
	SnapshotEnvView,
	SnapshotProduct,
	SnapshotView,
} from "../../contracts/snapshot-view.js";
import type { SnapshotProductBuilder } from "./publisher.js";
import { buildSnapshotProduct } from "./channel.js";

const EMPTY_STATS: UiState["stats"] = {
	totalMessages: 0,
	tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	cost: 0,
	contextUsage: { tokens: null, contextWindow: 0, percent: null },
};

export function buildSnapshotState(rev: number, env: SnapshotEnvView, conv: SnapshotConversationView | null): UiState {
	const base: UiState = {
		clientId: env.clientId,
		cwd: env.cwd,
		sessionId: conv?.sessionId ?? "",
		conversationId: conv?.conversationId ?? "",
		rev,
		messages: [],
		streamingMessage: null,
		isStreaming: false,
		model: null,
		thinkingLevel: "off",
		availableThinkingLevels: [],
		queue: { steering: [], followUp: [] },
		tools: [],
		version: env.settingsVersion,
		piConfigured: env.piConfigured,
		piAgentInstalled: env.piAgentInstalled,
		stats: EMPTY_STATS,
		pendingQuestion: null,
		bot: null,
	};
	if (!conv)
		return {
			...base,
			workspaceRoots: env.workspaceRoots ? [...env.workspaceRoots] : undefined,
			...sandboxAndWorktree(env),
		};
	return {
		...base,
		sessionKey: {
			engine: (conv.engine ?? "pi") as SessionKey["engine"],
			id: conv.sessionId || conv.conversationId,
		},
		...(env.workspaceRoots ? { workspaceRoots: [...env.workspaceRoots] } : {}),
		...(env.homeDir ? { homeDir: env.homeDir } : {}),
		...(env.desktopDir ? { desktopDir: env.desktopDir } : {}),
		...(env.capabilities ? { engineCapabilities: env.capabilities } : {}),
		...(conv.sessionFile ? { sessionFile: conv.sessionFile } : {}),

		isEphemeral: conv.isEphemeral === true,

		stats: conv.stats ?? EMPTY_STATS,
		messages: [...conv.messages],
		streamingMessage: conv.streamingMessage,
		isStreaming: conv.isStreaming,
		model: conv.model,
		thinkingLevel: conv.thinkingLevel,
		availableThinkingLevels: [...conv.availableThinkingLevels],
		queue: {
			steering: [...conv.steering],
			followUp: [...conv.followUp],
			...(conv.queueEntries ? { entries: conv.queueEntries } : {}),
		},
		...(conv.errorMessage ? { errorMessage: conv.errorMessage } : {}),
		...(conv.retry ? { retry: conv.retry } : {}),

		...(conv.compaction ? { compaction: conv.compaction } : {}),
		...(conv.turnTiming ? { turnTiming: conv.turnTiming } : {}),
		...(conv.agentPreset ? { agentPreset: conv.agentPreset } : {}),
		permission: conv.permission ?? null,

		plan: conv.plan ?? null,
		planMode: conv.delegateMode !== undefined ? conv.planMode === true : false,
		delegateMode: conv.delegateMode === true,
		delegateConvId: conv.delegateConvId ?? null,
		...(conv.draft ? { draft: conv.draft } : {}),
		...(conv.pendingApprovals && conv.pendingApprovals.length > 0 ? { pendingApprovals: conv.pendingApprovals } : {}),
		...sandboxAndWorktree(env),
		pendingQuestion: conv.pendingQuestion ?? null,

		...(conv.actionSuggestions && conv.actionSuggestions.length > 0
			? { actionSuggestions: conv.actionSuggestions }
			: {}),
		bot: conv.bot ?? null,
		...(conv.nativeCli ? { nativeCli: conv.nativeCli } : {}),
		tools: [...conv.tools],
	};
}

function sandboxAndWorktree(env: SnapshotEnvView): { sandbox?: SandboxInfo | null; worktree?: WorktreeInfo | null } {
	return {
		...(env.sandbox !== undefined ? { sandbox: env.sandbox } : {}),
		...(env.worktree !== undefined ? { worktree: env.worktree } : {}),
	};
}

export function createSnapshotProductBuilder(getView: () => SnapshotView): SnapshotProductBuilder {
	return {
		product: (frame): SnapshotProduct => {
			const state = buildSnapshotState(frame.rev, getView().env, getView().conversation);
			const { messages, ...light } = state;
			return buildSnapshotProduct(light, messages);
		},
	};
}

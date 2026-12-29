import {
	createDelegateModeGate,
	createHostToolSource,
	createPlanModeGate,
	type DelegateModeGate,
	type HostToolSource,
	type PlanModeGate,
	type PluginDef,
	type ProfilePatch,
} from "../../keel-engine/src/index.js";
import { isInsideRoots } from "../path-boundary.js";
import type { HostDelegatePolicy } from "../delegate-bridge.js";
import type { HostPlanModePolicy } from "../plan-mode-bridge.js";
import { CANCELLED, fromQuestionResult, toUiQuestions } from "./ask-user-bridge.js";
import type { ApprovalBridge } from "./keel-approval-bridge.js";
import { buildKeelProfile } from "./keel-profile.js";
import { collectHostToolEntries } from "./keel-host-tools.js";
import type { RemoteSshTarget } from "./keel-ssh-backend.js";
import { createRemoteBackendPlugin, type RemoteSshTransport } from "./keel-ssh-backend.js";
import { createSandboxBackendPlugin } from "./keel-sandbox-backend.js";
import { createTranscript } from "./keel-transcript.js";
import type { SubagentSinkBridge } from "./subagent-sink-bridge.js";
import type { KeelExternalTool } from "./keel-external-tool.js";
import type { InternalMcpToolDef } from "../universal/internal-mcp.js";
import type {
	AgentSession,
	ModelRef,
	ModelTransport,
	PluginHost,
	ToolCallContext,
	TranscriptLeaseRegistry,
} from "../../keel-engine/src/index.js";
import type { AgentEventSink } from "../universal/driver-base.js";
import type { ApprovalPreDecision } from "../../keel-engine/src/plugins/approval.js";

export interface KeelPlanContext {
	readonly cwd: string;
	readonly agentDir?: string;
	readonly dataDir?: string;
	readonly transport?: ModelTransport;

	readonly remote?: RemoteSshTarget;

	readonly sandboxRoot?: string;

	readonly hostTools: () => readonly InternalMcpToolDef[];
	readonly externalTools?: (cwd: string) => readonly KeelExternalTool[];
	readonly planModePolicy?: HostPlanModePolicy;
	readonly delegateModePolicy?: HostDelegatePolicy;
	readonly approvalDecider?: (call: ToolCallContext) => ApprovalPreDecision;
	readonly approvals: ApprovalBridge;
	readonly subagents: SubagentSinkBridge;

	readonly retrySettings?: () => { readonly maxRetries?: number } | undefined;
	readonly leases: TranscriptLeaseRegistry;

	readonly session: () => AgentSession | null;
	readonly host: () => PluginHost | null;
	readonly model: () => ModelRef | null;
	readonly sink: () => AgentEventSink | null;
}

export interface KeelPlan {
	readonly base: readonly PluginDef[];
	readonly patches: readonly ProfilePatch[];
	readonly hostToolSource: HostToolSource;
	readonly planGate: PlanModeGate | null;
	readonly delegateGate: DelegateModeGate | null;
}

export function buildKeelPlan(ctx: KeelPlanContext): KeelPlan {
	const hostToolSource = createHostToolSource(() =>
		collectHostToolEntries({
			external: ctx.externalTools?.(ctx.cwd) ?? [],
			internal: ctx.hostTools(),
		}),
	);
	const planGate = ctx.planModePolicy
		? createPlanModeGate({ denial: ({ toolName, args }) => ctx.planModePolicy!.denial(toolName, args) })
		: null;
	const delegateGate = ctx.delegateModePolicy
		? createDelegateModeGate({ denial: ({ toolName, args }) => ctx.delegateModePolicy!.denial(toolName, args) })
		: null;
	const { base, patches } = buildKeelProfile({
		cwd: ctx.cwd,
		...(ctx.agentDir ? { agentDir: ctx.agentDir } : {}),

		pathGuard: (target) => isInsideRoots(target, [ctx.cwd]),
		...(ctx.remote ? { remoteBackend: createRemoteBackendPlugin(ctx.remote) } : {}),
		...(ctx.sandboxRoot && !ctx.remote
			? {
					sandboxBackend: createSandboxBackendPlugin({
						root: ctx.sandboxRoot,
						pathGuard: (target) => isInsideRoots(target, [ctx.sandboxRoot!]),
					}),
				}
			: {}),
		hostTransport: Boolean(ctx.transport),
		planGate,
		delegateGate,
		hostToolSource,
		hooks: {
			onPromoteTools: (_sessionId, names) => {
				ctx.session()?.promoteTools(names);
			},
			subagent: {
				getHost: () => ctx.host()!,
				getModel: () => ctx.model() ?? { provider: "pending", id: "default" },
				getCwd: () => ctx.cwd,

				transcriptFor: ({ sessionId }) =>
					createTranscript({ dataDir: ctx.dataDir, sessionId, cwd: ctx.cwd, leases: ctx.leases }),
				parentTranscript: () => ctx.session()?.transcriptStore,
				callbacks: ctx.subagents.callbacks(() => ctx.session()?.id ?? ""),
				...(ctx.retrySettings ? { getRetrySettings: ctx.retrySettings } : {}),
			},
			decideApproval: (call) => ctx.approvals.decide(call),
			...(ctx.approvalDecider ? { predecideApproval: ctx.approvalDecider } : {}),
			askUser: async (questions, signal) => {
				const sink = ctx.sink();
				if (!sink?.onAskUserQuestions) return CANCELLED;
				return fromQuestionResult(await sink.onAskUserQuestions(toUiQuestions(questions), signal));
			},
		},
	});
	return { base, patches, hostToolSource, planGate, delegateGate };
}

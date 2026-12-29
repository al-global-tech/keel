import type { PageCallFn } from "./page.js";
import type { PhoneCallFn } from "./phone.js";

export interface HostToolApprovalCategory {
	id: string;
	label: string;
	labelEn: string;
}

export interface HostToolApprovalDecision {
	decision: "approve" | "deny" | "edit";
	reason?: string;
	editedParams?: unknown;
}

export type HostToolAskApproval = (
	toolCallId: string,
	toolName: string,
	params: unknown,
	reason?: string,
	reasonEn?: string,
	conversationId?: string,
	category?: HostToolApprovalCategory,
) => Promise<HostToolApprovalDecision>;

export interface HostToolMountContext {
	clientId: string;
	cwd: string;
	conversationId: string;

	botId?: string;

	agentProfile?: () => import("./agent-profile.js").ConversationAgentProfile | undefined;

	sessionFile?(): string | undefined;
	lang(): string;

	askApproval?: HostToolAskApproval;
}

export interface ManualCompactionSink {
	stats(): { messageCount: number; estimatedTokens: number };
	enqueue(request: {
		instructions: string;
		focus: string;
		keepRecentTokens?: number;
		summary?: string;

		resume?: boolean;
	}): void;
}

export type HostTurnContext = (input: { messages: readonly unknown[] }) => string | undefined;

export interface HostToolPorts {

	schedule?(ctx: HostToolMountContext): unknown;

	presentFiles?(ctx: HostToolMountContext): unknown;

	skill?(ctx: HostToolMountContext): unknown;

	browserScript?(ctx: HostToolMountContext, pageCall: PageCallFn): unknown;

	browserDesign?(ctx: HostToolMountContext, pageCall: PageCallFn): unknown;

	claimFiles?(ctx: HostToolMountContext & { title: string }): unknown;

	claimReminder?(ctx: HostToolMountContext & { title: string }): HostTurnContext | undefined;

	obsRecall?(ctx: HostToolMountContext): unknown;

	editTool?(ctx: HostToolMountContext): unknown;

	canvas?(ctx: HostToolMountContext): unknown;

	memory?(ctx: HostToolMountContext & { readOnly?: boolean }): unknown;

	decide?(ctx: HostToolMountContext): unknown;

	compactContext?(ctx: HostToolMountContext, sink: ManualCompactionSink): unknown;

	worktree?(ctx: HostToolMountContext): unknown;

	sandbox?(ctx: HostToolMountContext): unknown;

	mcpManage?(ctx: HostToolMountContext): unknown;

	phone?(ctx: HostToolMountContext, phoneCall: PhoneCallFn): unknown;

	enginePlugin?(ctx: HostToolMountContext): unknown;
}

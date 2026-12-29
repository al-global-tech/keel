import { isUnattendedClientId } from "../client-id-utils.js";
import type { AskUserWaiter } from "../domains/interactions/questions.js";
import type { ApprovalWaiter } from "../domains/interactions/wire.js";
import type { ServerMessage, UiPendingQuestion, UiToolApproval } from "../../../../shared/protocol.js";
import type { ClientRuntime } from "./client-runtime.js";

export interface GlobalInteractionsDeps {
	runtimes: ReadonlyMap<string, ClientRuntime>;
	askWaiters: ReadonlyMap<string, AskUserWaiter>;
	approvalWaiters: ReadonlyMap<string, ApprovalWaiter>;
	deliverTo: (clientId: string, msg: ServerMessage) => void;
}

type GlobalInteractionsFrame = Extract<ServerMessage, { type: "global_interactions" }>;
type RelayedInteractionFrame = Extract<
	ServerMessage,
	{ type: "question_pending" | "question_retracted" | "tool_approval_pending" | "tool_approval_resolved" }
>;

function isRelayedInteractionFrame(msg: ServerMessage): msg is RelayedInteractionFrame {
	return (
		msg.type === "question_pending" ||
		msg.type === "question_retracted" ||
		msg.type === "tool_approval_pending" ||
		msg.type === "tool_approval_resolved"
	);
}

export function collectGlobalInteractions(
	deps: GlobalInteractionsDeps,
	excludeOwnerId?: string,
): GlobalInteractionsFrame {
	const questions: UiPendingQuestion[] = [];
	const approvals: UiToolApproval[] = [];
	for (const [ownerId, ownerRuntime] of deps.runtimes) {
		if (ownerId === excludeOwnerId || !isUnattendedClientId(ownerId)) continue;
		const askWaiter = deps.askWaiters.get(ownerId);
		if (askWaiter) {
			for (const q of askWaiter.list()) {
				const convTitle = q.conversationId ? ownerRuntime.registry.get(q.conversationId)?.meta.title : undefined;
				questions.push({
					id: q.id,
					questions: q.questions,
					owner: ownerId,
					global: true,
					createdAt: q.createdAt,
					...(q.conversationId ? { conversationId: q.conversationId } : {}),
					...(convTitle ? { conversationTitle: convTitle } : {}),
				});
			}
		}
		const approvalWaiter = deps.approvalWaiters.get(ownerId);
		if (approvalWaiter) {
			for (const a of approvalWaiter.list()) {
				const convTitle = a.conversationId ? ownerRuntime.registry.get(a.conversationId)?.meta.title : undefined;
				approvals.push({
					...a,
					owner: ownerId,
					global: true,
					...(convTitle && !a.conversationTitle ? { conversationTitle: convTitle } : {}),
				});
			}
		}
	}
	return { type: "global_interactions", questions, approvals };
}

export function sendGlobalInteractionsTo(deps: GlobalInteractionsDeps, viewerId: string): void {
	if (isUnattendedClientId(viewerId)) return;
	deps.deliverTo(viewerId, collectGlobalInteractions(deps));
}

export function broadcastGlobalInteractions(deps: GlobalInteractionsDeps, excludeOwnerId?: string): void {
	const summary = collectGlobalInteractions(deps, excludeOwnerId);
	for (const viewerId of deps.runtimes.keys()) {
		if (viewerId === excludeOwnerId || isUnattendedClientId(viewerId)) continue;
		deps.deliverTo(viewerId, summary);
	}
}

export function relayUnattendedInteractionFrame(
	deps: GlobalInteractionsDeps,
	ownerId: string,
	msg: ServerMessage,
): void {
	if (!isUnattendedClientId(ownerId) || !isRelayedInteractionFrame(msg)) return;
	const convId = "conversationId" in msg ? msg.conversationId : undefined;
	const existingTitle = "conversationTitle" in msg ? msg.conversationTitle : undefined;
	const convTitle = convId && !existingTitle ? deps.runtimes.get(ownerId)?.registry.get(convId)?.meta.title : undefined;
	const relayed: ServerMessage = {
		...msg,
		owner: ownerId,
		global: true,
		...(convTitle ? { conversationTitle: convTitle } : {}),
	};
	const summary = collectGlobalInteractions(deps);
	for (const viewerId of deps.runtimes.keys()) {
		if (isUnattendedClientId(viewerId)) continue;
		deps.deliverTo(viewerId, relayed);
		deps.deliverTo(viewerId, summary);
	}
}

export function settleClientWaiters(askWaiter?: AskUserWaiter, approvalWaiter?: ApprovalWaiter): void {
	if (askWaiter) {
		for (const convId of new Set(askWaiter.list().map((q) => q.conversationId))) {
			askWaiter.cancelConversation(convId, "会话已关闭");
		}
	}
	approvalWaiter?.settleAll("deny", "会话已关闭");
}

export function resolveGlobalToolApproval(
	approvalWaiters: ReadonlyMap<string, ApprovalWaiter>,
	id: string,
	decision: "approve" | "deny" | "edit",
	editedParams?: unknown,
	reason?: string,
	owner?: string,
): boolean {
	if (owner) {
		return approvalWaiters.get(owner)?.resolve(id, decision, editedParams, reason) ?? false;
	}
	for (const waiter of approvalWaiters.values()) {
		if (waiter.resolve(id, decision, editedParams, reason)) return true;
	}
	return false;
}

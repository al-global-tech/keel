export type ChatModeKind = "plan" | "delegate";

interface ModeRecord {
	plan: boolean;
	delegate: boolean;
	delegateConvId?: string | null;
}

const OFF: ModeRecord = { plan: false, delegate: false, delegateConvId: null };

export class ChatModeState {
	private readonly byConversation = new Map<string, ModeRecord>();

	modeOf(kind: ChatModeKind, conversationId?: string): boolean {
		if (!conversationId) return false;
		return this.byConversation.get(conversationId)?.[kind] === true;
	}

	planModeOf(conversationId?: string): boolean {
		return this.modeOf("plan", conversationId);
	}

	delegateModeOf(conversationId?: string): boolean {
		return this.modeOf("delegate", conversationId);
	}

	delegateConvIdOf(conversationId?: string): string | null {
		if (!conversationId) return null;
		return this.byConversation.get(conversationId)?.delegateConvId ?? null;
	}

	setDelegateConvId(conversationId: string, delegateConvId: string | null): void {
		const current = this.byConversation.get(conversationId) ?? OFF;
		this.byConversation.set(conversationId, { ...current, delegateConvId });
	}

	setMode(kind: ChatModeKind, enabled: boolean, conversationId?: string): void {
		if (!conversationId) return;
		const current = this.byConversation.get(conversationId) ?? OFF;
		this.byConversation.set(conversationId, {
			...current,
			[kind]: enabled,
			...(kind === "delegate" && !enabled ? { delegateConvId: null } : {}),
		});
	}
}

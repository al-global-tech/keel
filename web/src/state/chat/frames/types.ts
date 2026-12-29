import type { Dispatch, MutableRefObject } from "react";
import type { AppSendContext } from "../../../app-globals";
import type { MessageKey } from "../../../i18n/catalog";
import type { PendingCwd } from "../../../pending-workspace";
import type { QuestionSource } from "../../../pending-question";
import type { makeTerminalBridge } from "../../../terminal-bridge";
import type { ClientMessage, ServerMessage, UiPendingQuestion } from "../../../types";
import type { Action, ChatState } from "../types";

export interface FrameContext {

	ws: WebSocket;
	wsRef: MutableRefObject<WebSocket | null>;
	bridgeRef: MutableRefObject<ReturnType<typeof makeTerminalBridge>>;
	chatApi: MutableRefObject<{ chat: ChatState }>;
	dispatch: Dispatch<Action>;
	send: (msg: ClientMessage, context?: AppSendContext) => boolean;
	t: (key: MessageKey) => string;

	noticeId: MutableRefObject<number>;
	pendingCwdRef: MutableRefObject<PendingCwd>;
	pendingNewChatPromoteRef: MutableRefObject<{ prevConvId?: string } | null>;
	answeredQuestionsRef: MutableRefObject<Set<string>>;
	questionSourceRef: MutableRefObject<QuestionSource>;
	serverRunIdRef: MutableRefObject<string | null>;
	retryRef: MutableRefObject<number>;

	lastDeltaSeqRef: MutableRefObject<Map<string, number>>;
	requestState: (ws: WebSocket | null) => void;
	scheduleResync: () => void;
	noteDeltaSeq: (conversationId: string, seq: number) => void;
	syncPendingQuestion: (p: UiPendingQuestion | null | undefined, activeConversationId: string) => void;
	reconnect: () => void;

	handshakeLatencyMs: () => number | null;

	syncActiveId: () => string | undefined;
	setSyncActiveId: (id: string | undefined) => void;
	setLastReactActiveId: (id: string | undefined) => void;
	currentActiveId: () => string | undefined;
}

export type FrameHandlerMap = {
	[K in ServerMessage["type"]]?: (ctx: FrameContext, msg: Extract<ServerMessage, { type: K }>) => void;
};

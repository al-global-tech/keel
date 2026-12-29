import { WebUIContext } from "../webui-context.js";
import type { ServerMessage } from "../../shared/protocol.js";

export interface UniversalUiBridge {
	readonly webUi: WebUIContext;

	refresh(): void;

	syncCurrent(): void;

	uiContextOf(conversationId: string): unknown;

	release(conversationId: string): void;
}

export function createUniversalUiBridge(opts: {

	send: (msg: ServerMessage) => void;

	activeConversationId: () => string;
}): UniversalUiBridge {
	const webUi = new WebUIContext((msg) => opts.send(msg), {
		activeConversationId: () => opts.activeConversationId() || null,
	});
	return {
		webUi,
		refresh: () => webUi.refresh(),
		syncCurrent: () => webUi.syncCurrent(),
		uiContextOf: (conversationId) => (conversationId ? webUi.forConversation(conversationId) : webUi),
		release: (conversationId) => webUi.releaseConversation(conversationId),
	};
}

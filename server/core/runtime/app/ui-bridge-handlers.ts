import type { ClockPort, TransportPort } from "../contracts/ports.js";
import type { UiBridgePort } from "../contracts/ui-bridge.js";
import type { Conversation, ConversationRegistry } from "../kernel/conversation/index.js";
import { createUiBridgeHandlers, type UiBridgeHandlers } from "../domains/ui-bridge/index.js";

export type { UiBridgeHandlers };

export interface UiBridgeRuntime {

	readonly options: {
		readonly transport: TransportPort;
		readonly clock: ClockPort;
		getLang?(): string;
		readonly uiBridge?: () => UiBridgePort | undefined;
	};

	readonly registry: ConversationRegistry<Conversation>;
	readonly publisher: { request(): void };
	activeConversationId(): string | undefined;
}

export function createUiBridgeHandlersFor(runtime: UiBridgeRuntime): UiBridgeHandlers {
	return createUiBridgeHandlers({
		uiBridge: () => runtime.options.uiBridge?.(),
		emit: (msg) => runtime.options.transport.send(msg),
		isClosed: () => runtime.options.transport.isClosed(),
		clock: runtime.options.clock,
		getLang: () => runtime.options.getLang?.() ?? "zh",
		isConversationAlive: (conversationId) => runtime.registry.has(conversationId),
		activeConversationId: () => runtime.activeConversationId(),
		flushSnapshot: () => runtime.publisher.request(),
	});
}

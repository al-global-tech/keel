import type { ToolInfoPort } from "../contracts/session.js";
import type { Conversation } from "../kernel/conversation/index.js";
import { createToolInventory, type ToolInspectHost } from "../adapters/sdk/tool-inspector.js";
import { createToolInfoHandlers, type ToolInfoHandlers } from "../domains/tools/index.js";
import type { ConversationRegistry } from "../kernel/conversation/index.js";
import type { TransportPort } from "../contracts/ports.js";
import type { SessionRegistry } from "./session-registry.js";

export type { ToolInfoHandlers };

export interface ToolInfoRuntime {

	readonly registry: ConversationRegistry<Conversation>;
	readonly options: {

		readonly sessions?: SessionRegistry;

		readonly toolInfo?: () => ToolInfoPort | undefined;

		readonly transport: TransportPort;
	};
}

export function createToolInfoHandlersFor(runtime: ToolInfoRuntime): ToolInfoHandlers {
	return createToolInfoHandlers({
		inventory: () => {
			const conv = runtime.registry.activeConv();
			const opened = conv ? runtime.options.sessions?.get(conv.id) : undefined;

			return opened ? createToolInventory(opened.session as unknown as ToolInspectHost) : undefined;
		},
		...(runtime.options.toolInfo ? { port: runtime.options.toolInfo } : {}),
		emit: (msg) => runtime.options.transport.send(msg),
	});
}

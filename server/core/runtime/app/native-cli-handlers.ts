import type { NativeCliPort } from "../contracts/native-cli.js";
import type { TransportPort } from "../contracts/ports.js";
import type { Conversation, ConversationInit, ConversationRegistry } from "../kernel/conversation/index.js";
import {
	createNativeCliHandlers,
	type NativeCliConversations,
	type NativeCliHandlers,
} from "../domains/native-cli/index.js";

export type { NativeCliHandlers };

export interface NativeCliRuntime {

	readonly options: {
		readonly transport: TransportPort;
		readonly nativeCli?: () => NativeCliPort | undefined;
	};
	readonly registry: ConversationRegistry<Conversation>;
	readonly publisher: { request(): void };

	readonly cwd: string;

	readonly pushConversations: () => void;

	noteSessionFile?(file: string, cwd?: string): void;

	refreshSessions?(): void;

	readonly nativeCliState?: NativeCliConversations;
	activeConversationId(): string | undefined;
	createConversation(init?: Partial<ConversationInit>): Conversation;
}

export function createNativeCliHandlersFor(runtime: NativeCliRuntime): NativeCliHandlers {
	return createNativeCliHandlers({
		nativeCli: () => runtime.options.nativeCli?.(),
		registry: runtime.registry,
		createConversation: (init) => runtime.createConversation(init),
		cwd: () => runtime.cwd,
		activeConversationId: () => runtime.activeConversationId(),
		pushConversations: () => runtime.pushConversations(),
		...(runtime.noteSessionFile
			? { noteSessionFile: (file: string, cwd?: string) => runtime.noteSessionFile?.(file, cwd) }
			: {}),
		...(runtime.refreshSessions ? { refreshSessions: () => runtime.refreshSessions?.() } : {}),
		...(runtime.nativeCliState ? { state: runtime.nativeCliState } : {}),
		flushSnapshot: () => runtime.publisher.request(),
		emit: (msg) => runtime.options.transport.send(msg),
		isClosed: () => runtime.options.transport.isClosed(),
	});
}

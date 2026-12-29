import type { NativeCliConfig } from "../../../../../shared/protocol.js";

export interface NativeCliBinding {
	config: NativeCliConfig;
	terminalId: string;
}

export class NativeCliConversations {
	private readonly byConversation = new Map<string, NativeCliBinding>();

	bind(conversationId: string, config: NativeCliConfig, terminalId: string): NativeCliBinding {
		const binding: NativeCliBinding = { config, terminalId };
		this.byConversation.set(conversationId, binding);
		return binding;
	}

	get(conversationId: string): NativeCliBinding | undefined {
		return this.byConversation.get(conversationId);
	}
}

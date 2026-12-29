import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { ConversationId } from "../../contracts/ids.js";
import type { QuickAskConversationSnapshot, QuickAskConversationSource } from "../../contracts/plugin.js";
import type { QuickAskConversationFacts, QuickAskConversationReadPort } from "../../contracts/quick-ask.js";
import type { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";
import { normalizePathKey } from "../../projects-schema.js";

export interface QuickAskReadOptions {
	registry: ConversationRegistry<Conversation>;

	messagesOf(conversationId: ConversationId): readonly { role: string; content?: unknown }[] | undefined;

	nativeCliOf?(conversationId: ConversationId): { terminalId: string; preset: string } | undefined;

	port(): QuickAskConversationReadPort | undefined;
}

function conversationOf(
	registry: ConversationRegistry<Conversation>,
	source: QuickAskConversationSource,
): Conversation | undefined {
	if (source.conversationId) return registry.get(source.conversationId);
	if (!source.sessionFile) return undefined;
	const byIndex = registry.bySessionFile(source.sessionFile);
	if (byIndex) return byIndex;
	const key = normalizePathKey(source.sessionFile);
	return registry.list().find((conv) => conv.meta.sessionFile && normalizePathKey(conv.meta.sessionFile) === key);
}

function factsOf(conv: Conversation, options: QuickAskReadOptions): QuickAskConversationFacts | undefined {
	const liveFile = conv.meta.sessionFile;
	const cli = options.nativeCliOf?.(conv.id);
	if (conv.meta.kind === "cli" && !cli) return undefined;
	return {
		title: conv.meta.title,
		cwd: conv.meta.cwd,
		...(liveFile ? { sessionFile: liveFile } : {}),
		...(() => {
			const messages = options.messagesOf(conv.id);
			return messages ? { messages } : {};
		})(),
		...(cli ? { terminalId: cli.terminalId, preset: cli.preset } : {}),
	};
}

export function readQuickAskConversation(
	source: QuickAskConversationSource,
	signal: AbortSignal,
	options: QuickAskReadOptions,
): Promise<QuickAskConversationSnapshot | undefined> {
	const port = options.port();
	if (!port) throw new CoreEngineNotReadyError("readQuickAskConversation");
	return resolve(source, signal, options, port);
}

async function resolve(
	source: QuickAskConversationSource,
	signal: AbortSignal,
	options: QuickAskReadOptions,
	port: QuickAskConversationReadPort,
): Promise<QuickAskConversationSnapshot | undefined> {
	signal.throwIfAborted();

	const conv = conversationOf(options.registry, source);
	if (conv) {
		const liveFile = conv.meta.sessionFile;

		if (source.sessionFile && (!liveFile || normalizePathKey(liveFile) !== normalizePathKey(source.sessionFile)))
			return undefined;
		const facts = factsOf(conv, options);
		if (!facts) return undefined;
		return port.read({ source, conversation: facts }, signal);
	}

	if (!source.sessionFile) return undefined;
	return port.read({ source }, signal);
}

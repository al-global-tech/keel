import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { ConversationId } from "../../contracts/ids.js";
import type { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";

export interface SessionPersistPort {
	isPersisted(session: unknown): boolean;
	persist(input: { session: unknown; sessionBaseDir: string; cwd: string }): Promise<string>;
}

export interface PersistConversationOptions {
	registry: ConversationRegistry<Conversation>;

	sessionOf(conversationId: ConversationId): unknown;

	sessionBaseDirOf(conv: Conversation): string;

	sessionPersist?: SessionPersistPort;

	pushConversations?(): void;
	pushProjects?(): Promise<void> | void;
	flushSnapshot(): void;
	notice(level: "info" | "warning" | "error", text: string, textEn: string): void;
}

export interface PersistConversationHandlers {
	persistConversation(id: string): Promise<void>;
}

export function createPersistConversationHandlers(options: PersistConversationOptions): PersistConversationHandlers {
	return {
		persistConversation(id: string): Promise<void> {

			const persist = options.sessionPersist;
			if (!persist) throw new CoreEngineNotReadyError("persistConversation");
			return run(id, persist, options);
		},
	};
}

async function run(id: string, persist: SessionPersistPort, options: PersistConversationOptions): Promise<void> {
	const conv = options.registry.get(id);
	if (!conv) {
		options.notice("warning", "该对话不存在或已关闭", "This conversation does not exist or is already closed");
		return;
	}
	const session = options.sessionOf(id);
	if (session && persist.isPersisted(session)) {
		options.notice(
			"info",
			`对话「${conv.meta.title}」已是持久化对话，无需固化`,
			`Conversation "${conv.meta.title}" is already persistent`,
		);
		return;
	}
	if (!session) {
		options.notice(
			"warning",
			`对话「${conv.meta.title}」的会话尚未打开，无法固化`,
			`Conversation "${conv.meta.title}" has no open session yet`,
		);
		return;
	}
	let sessionFile: string;
	try {
		sessionFile = await persist.persist({
			session,
			sessionBaseDir: options.sessionBaseDirOf(conv),
			cwd: conv.meta.cwd,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		options.notice("error", `固化对话失败：${message}`, `Failed to persist the conversation: ${message}`);
		return;
	}

	options.registry.bindSessionFile(conv.id, sessionFile);

	conv.promoteToConversation();
	options.pushConversations?.();
	await options.pushProjects?.();
	options.flushSnapshot();
	options.notice(
		"info",
		`已将对话「${conv.meta.title}」保存为正式对话，并存入历史记录`,
		`Saved conversation "${conv.meta.title}" to history`,
	);
}

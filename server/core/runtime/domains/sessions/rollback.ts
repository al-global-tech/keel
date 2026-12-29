import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { ConversationId } from "../../contracts/ids.js";
import type { MessageEditSession } from "../../contracts/turns.js";
import type { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";
import { restoreLeaf } from "./leaf.js";

export interface SessionRollbackOptions {
	registry: ConversationRegistry<Conversation>;

	editorOf?(conversationId: ConversationId): MessageEditSession | undefined;

	entryIdOf?(editor: MessageEditSession, messageId: string): string | undefined;

	afterReload?(conversationId: ConversationId): void;
	flushSnapshot(): void;
	notice(level: "info" | "warning" | "error", text: string, textEn: string): void;
}

export interface SessionRollbackHandlers {
	rollbackSession(messageId: string, conversationId?: string): Promise<void>;
}

export function createSessionRollbacks(options: SessionRollbackOptions): SessionRollbackHandlers {
	const notice = options.notice;
	const flush = (): void => options.flushSnapshot();

	async function runRollback(
		conv: Conversation,
		editor: MessageEditSession,
		messageId: string,
		entryIdOf: (editor: MessageEditSession, messageId: string) => string | undefined,
		editorOf: (conversationId: ConversationId) => MessageEditSession | undefined,
	): Promise<void> {
		const entryId = entryIdOf(editor, messageId);
		if (!entryId) {
			notice(
				"error",
				"找不到指定的回滚检查点（可能已被压缩或不存在）",
				"Rollback checkpoint not found (may have been compacted or not exist)",
			);
			flush();
			return;
		}

		const previousLeaf = editor.leafId();
		const token = editor.sessionToken();
		const stillCurrent = (): boolean =>
			options.registry.get(conv.id) === conv && editorOf(conv.id)?.sessionToken() === token;
		try {
			if (editor.isStreaming) await editor.abort?.();
			if (!stillCurrent()) return;

			editor.clearQueue?.();
			conv.queues.clear();
			try {
				editor.branch(entryId);
				editor.rebuildMessages();
				await editor.reload();
			} catch (error) {
				if (stillCurrent()) restoreLeaf(editor, previousLeaf);
				throw error;
			}
			if (!stillCurrent()) return;
			options.afterReload?.(conv.id);
			notice(
				"info",
				"已回滚至选定消息，后续内容已丢弃，可直接继续对话。",
				"Rolled back to selected message; subsequent content discarded, ready to continue.",
			);
		} catch (error) {
			notice("error", `回滚失败：${(error as Error).message}`, `Rollback failed: ${(error as Error).message}`);
		} finally {
			flush();
		}
	}

	return {
		rollbackSession(messageId: string, conversationId?: string): Promise<void> {
			const editorOf = options.editorOf;
			if (!editorOf) throw new CoreEngineNotReadyError("rollbackSession");
			const entryIdOf = options.entryIdOf;
			if (!entryIdOf) throw new CoreEngineNotReadyError("rollbackSession.entryIdOf");
			const conv = conversationId ? options.registry.get(conversationId) : options.registry.activeConv();
			if (!conv) {
				notice("error", "回滚失败：对话已不在运行中", "Rollback failed: the conversation is no longer running");
				flush();
				return Promise.resolve();
			}
			const editor = editorOf(conv.id);
			if (!editor) {
				notice(
					"error",
					"找不到指定的回滚检查点（可能已被压缩或不存在）",
					"Rollback checkpoint not found (may have been compacted or not exist)",
				);
				flush();
				return Promise.resolve();
			}
			return runRollback(conv, editor, messageId, entryIdOf, editorOf);
		},
	};
}

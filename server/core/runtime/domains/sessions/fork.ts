import { rm } from "node:fs/promises";
import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { ForkEvidencePort } from "../../contracts/fork.js";
import type { ConversationId, SessionFile } from "../../contracts/ids.js";
import type { MessageEditSession } from "../../contracts/turns.js";
import type { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";
import type { RebindRequest, RebindResult } from "./rebind.js";

export interface SessionForkOptions {
	registry: ConversationRegistry<Conversation>;

	editorOf?(conversationId: ConversationId): MessageEditSession | undefined;

	entryIdOf?(editor: MessageEditSession, messageId: string): string | undefined;

	baseEntryIdOf?(editor: MessageEditSession, entryId: string): string | null;

	createBranchFile?(input: { sessionFile: SessionFile; leafId: string }): Promise<SessionFile>;

	evidence?(): ForkEvidencePort | undefined;

	rebind?(request: RebindRequest): Promise<RebindResult>;
	flushSnapshot(): void;
	notice(level: "info" | "warning" | "error", text: string, textEn: string): void;
}

export interface SessionForkHandlers {
	forkSession(messageId: string, position?: "before" | "at", conversationId?: string): Promise<void>;
}

export function createSessionForks(options: SessionForkOptions): SessionForkHandlers {
	const notice = options.notice;
	const flush = (): void => options.flushSnapshot();

	const required = <T>(value: T | undefined, what: string): T => {
		if (!value) throw new CoreEngineNotReadyError(what);
		return value;
	};

	async function discard(branchFile: SessionFile): Promise<void> {
		await rm(branchFile, { force: true }).catch(() => {});
		const evidence = options.evidence?.();
		await Promise.resolve(evidence?.remove?.(branchFile)).catch(() => {});
	}

	async function runFork(
		editor: MessageEditSession,
		conv: Conversation,
		messageId: string,
		position: "before" | "at",
		createBranchFile: NonNullable<SessionForkOptions["createBranchFile"]>,
		rebind: NonNullable<SessionForkOptions["rebind"]>,
	): Promise<void> {
		let entryId: string | undefined;
		try {
			entryId = required(options.entryIdOf, "forkSession.entryIdOf")(editor, messageId);
		} catch (error) {
			notice("error", `派生分支会话失败：${(error as Error).message}`, `Failed to fork: ${(error as Error).message}`);
			flush();
			return;
		}
		if (!entryId) {
			notice(
				"error",
				"找不到指定的消息节点（可能已被压缩或不在当前分支）",
				"Message node to fork from not found (may have been compacted or is on another branch)",
			);
			flush();
			return;
		}

		const leafId =
			position === "at" ? entryId : required(options.baseEntryIdOf, "forkSession.baseEntryIdOf")(editor, entryId);
		if (!leafId) {
			notice(
				"error",
				"这条消息之前没有可分叉的内容（分叉会得到空会话）",
				"Nothing to fork before this message (the fork would be empty)",
			);
			flush();
			return;
		}

		const sourceFile = conv.meta.sessionFile ?? editor.sessionFile;
		const cwd = conv.meta.cwd;
		if (!sourceFile) {
			notice(
				"error",
				"该对话还没有会话文件，先发一条消息再派生分支",
				"This conversation has no transcript yet — send a message before forking",
			);
			flush();
			return;
		}

		let branchFile: SessionFile | undefined;
		try {
			branchFile = await createBranchFile({ sessionFile: sourceFile, leafId });
			const evidence = options.evidence?.();
			if (evidence) await evidence.copy(sourceFile, branchFile);
			await rebind({ cwd, sessionFile: branchFile });
			notice(
				"info",
				"🌱 已派生新分支会话并自动切换（原对话保持不变）",
				"🌱 Forked new branch session and switched to it (original preserved)",
			);
		} catch (error) {
			if (branchFile) await discard(branchFile);
			notice(
				"error",
				`派生分支会话失败：${(error as Error).message}`,
				`Failed to fork branch session: ${(error as Error).message}`,
			);
		} finally {
			flush();
		}
	}

	return {
		forkSession(messageId: string, position: "before" | "at" = "before", conversationId?: string): Promise<void> {
			const editorOf = required(options.editorOf, "forkSession");
			const createBranchFile = required(options.createBranchFile, "forkSession");
			const rebind = required(options.rebind, "forkSession");
			const conv = conversationId ? options.registry.get(conversationId) : options.registry.activeConv();
			if (!conv) {
				notice("error", "派生分支会话失败：对话已不在运行中", "Failed to fork: the conversation is no longer running");
				flush();
				return Promise.resolve();
			}
			const editor = editorOf(conv.id);
			if (!editor) {
				notice(
					"error",
					"找不到指定的消息节点（可能已被压缩或不在当前分支）",
					"Message node to fork from not found (may have been compacted or is on another branch)",
				);
				flush();
				return Promise.resolve();
			}
			return runFork(editor, conv, messageId, position, createBranchFile, rebind);
		},
	};
}

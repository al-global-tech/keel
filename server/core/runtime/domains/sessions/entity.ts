import { resolve } from "node:path";
import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { ConversationId } from "../../contracts/ids.js";
import type { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";
import { ownerCwdOf } from "../../session-search.js";
import type { RebindFrames, RebindRequest, RebindResult } from "./rebind.js";

export interface SessionEntityOptions {
	registry: ConversationRegistry<Conversation>;

	rebind?: (request: RebindRequest) => Promise<RebindResult>;

	displace?(conversation: Conversation): void;

	markPrompted?(conversationId: ConversationId): void;
	frames: RebindFrames;

	isAllowedPath?(path: string): boolean;

	resolveSessionPathById?(sessionId: string): Promise<string | undefined>;

	openSessionIdOf?(conversationId: string): string | undefined;

	noteSessionFile?(file: string | undefined, cwd?: string): void;
	notice(level: "info" | "warning" | "error", text: string, textEn: string): void;

	findSessionOwner?: (
		sessionFile: string,
	) => { title: string; isStreaming: boolean; clientId: string; conversationId: string } | undefined;

	attachSharedConversation?(owner: {
		clientId: string;
		conversationId: string;
		title: string;
		isStreaming: boolean;
	}): Promise<boolean>;

	followActiveProject?(): void;

	syncWorkspaceTo?(targetCwd: string): void;

	progress?(
		kind: "cwd" | "session",
		target: string,
		phase: "done" | "error",
		text: string,
		textEn: string,
		code?: string,
	): void;
}

export interface SessionEntityHandlers {

	switchSession(path: string, sessionId?: string, independent?: boolean, cwd?: string): Promise<void>;

	displace(conversation: Conversation): void;
}

export function createSessionEntityHandlers(options: SessionEntityOptions): SessionEntityHandlers {
	const rebindOf = (what: string): ((request: RebindRequest) => Promise<RebindResult>) => {
		const rebind = options.rebind;
		if (!rebind) throw new CoreEngineNotReadyError(what);
		return rebind;
	};
	const progress = options.progress;

	const reuse = (conversation: Conversation, target: string): void => {

		const active = options.registry.activeConv();
		if (active && active.id !== conversation.id) options.displace?.(active);
		options.registry.activate(conversation.id);
		options.markPrompted?.(conversation.id);
		options.noteSessionFile?.(target, conversation.meta.cwd);
		options.followActiveProject?.();
		options.frames.flush(true);
		options.frames.pushConversations?.();
		progress?.("session", target, "done", "会话加载完成", "Session loaded");
	};

	const opening = new Map<string, Promise<void>>();
	const openOnce = (target: string, run: () => Promise<void>): Promise<void> => {
		const pending = opening.get(target);
		if (pending) {

			return pending.then(() => {
				const opened = options.registry.bySessionFile(target);
				if (opened) reuse(opened, target);
			});
		}
		const flight = run().finally(() => {
			if (opening.get(target) === flight) opening.delete(target);
		});
		opening.set(target, flight);
		return flight;
	};

	const openTarget = (
		target: string,
		rebind: (request: RebindRequest) => Promise<RebindResult>,
		explicitCwd?: string,
	): Promise<void> => {
		const isAllowedPath = options.isAllowedPath;
		if (isAllowedPath && !isAllowedPath(target)) {
			options.notice(
				"error",
				"只能打开会话目录中的对话记录",
				"Only transcripts inside the session directory can be opened",
			);
			progress?.(
				"session",
				target,
				"error",
				"只能打开会话目录中的对话记录",
				"Only transcripts inside the session directory can be opened",
			);
			options.frames.flush(false);
			return Promise.resolve();
		}
		const holder = options.registry.bySessionFile(target);
		if (holder) {
			reuse(holder, target);
			return Promise.resolve();
		}
		return openOnce(target, () => {
			return ownerCwdOf(target).then(async (owner) => {

				const cwd = owner ?? (explicitCwd ?? "").trim();
				if (!cwd) {
					const text = "无法确定这份会话属于哪个目录，请选择它所在的目录后重新打开";
					const textEn = "Cannot tell which directory this session belongs to. Pick its directory and reopen it.";
					progress?.("session", target, "error", text, textEn, "session_cwd_unknown");
					options.notice("error", text, textEn);
					options.frames.flush(false);
					return;
				}
				try {
					const result = await rebind({ cwd, sessionFile: target });

					options.markPrompted?.(result.conversation.id);

					options.noteSessionFile?.(target, cwd);
					options.followActiveProject?.();

					options.frames.pushConversations?.();
					progress?.("session", target, "done", "会话加载完成", "Session loaded");
				} catch (error) {
					const message = (error as Error).message;
					const held = (error as { code?: string }).code === "session_held";
					if (held) {

						const holder = (error as { owner?: { clientId?: string; conversationId?: string } }).owner;
						const sharedOwner = holder?.clientId
							? {
									clientId: holder.clientId,
									conversationId: holder.conversationId ?? "",
									title: "",
									isStreaming: false,
								}
							: options.findSessionOwner?.(target);
						if (sharedOwner && options.attachSharedConversation) {
							const attached = await options.attachSharedConversation(sharedOwner).catch(() => false);
							if (attached) {
								options.syncWorkspaceTo?.(cwd);
								options.frames.pushConversations?.();
								progress?.("session", target, "done", "已打开共享会话（可直接继续聊）", "Opened shared session");
								return;
							}
						}
					}
					const text = held ? "这份转录正在另一处使用，请先在那边关闭或从原页面继续" : `会话加载失败：${message}`;
					const textEn = held
						? "This transcript is in use elsewhere. Close it there or continue in the original page."
						: `Failed to load session: ${message}`;
					progress?.("session", target, "error", text, textEn);
					options.notice("error", text, textEn);
				}
			});
		});
	};
	return {

		displace: (conversation: Conversation) => options.displace?.(conversation),

		switchSession(path: string, sessionId?: string, _independent?: boolean, cwd?: string): Promise<void> {
			const rebind = rebindOf("switchSession");
			const wanted = (sessionId ?? "").trim();
			const rawPath = (path ?? "").trim();
			const matchOpenBySessionId = (sid: string) =>
				options.registry.list().find((conv) => Boolean(sid) && (conv.meta.sessionFile ?? "").includes(sid));

			const looksLikeId =
				!rawPath ||
				(!rawPath.includes("/") &&
					!rawPath.includes("\\") &&
					!rawPath.endsWith(".jsonl") &&
					!options.registry.has(rawPath));
			if (looksLikeId) {
				const lookupId = wanted || rawPath;
				const opened = lookupId ? matchOpenBySessionId(lookupId) : undefined;
				if (opened) {
					reuse(opened, opened.meta.sessionFile ?? lookupId);
					return Promise.resolve();
				}

				if (lookupId && options.resolveSessionPathById) {
					return options
						.resolveSessionPathById(lookupId)
						.then((file) => {
							if (!file) throw new Error(`Session not found: ${lookupId}`);
							return switchSessionResolved(file, rebind, cwd);
						})
						.catch((error: unknown) => {
							const message = error instanceof Error ? error.message : String(error);
							progress?.("session", lookupId, "error", `未找到会话：${lookupId}`, message);
							options.notice("warning", `未找到会话：${lookupId}`, `Session not found: ${lookupId}`);
							options.frames.flush(false);
						});
				}
				options.notice(
					"warning",
					lookupId ? `未找到会话：${lookupId}` : "缺少会话路径",
					lookupId ? `Session not found: ${lookupId}` : "Session path is missing",
				);
				progress?.(
					"session",
					lookupId,
					"error",
					lookupId ? `未找到会话：${lookupId}` : "缺少会话路径",
					lookupId ? `Session not found: ${lookupId}` : "Session path is missing",
				);
				options.frames.flush(false);
				return Promise.resolve();
			}

			return switchSessionResolved(rawPath, rebind, cwd);
		},
	};

	function switchSessionResolved(rawPath: string, rebind: ReturnType<typeof rebindOf>, cwd?: string): Promise<void> {
		const target = resolve(rawPath);

		const local = options.registry.bySessionFile(target);
		if (local) {
			reuse(local, target);
			return Promise.resolve();
		}
		const owner = options.findSessionOwner?.(target);
		if (owner && options.attachSharedConversation) {

			const attach = options.attachSharedConversation;
			return attach({
				clientId: owner.clientId,
				conversationId: owner.conversationId,
				title: owner.title,
				isStreaming: owner.isStreaming,
			}).then(
				(attached) => {
					if (attached) {
						options.frames.pushConversations?.();
						progress?.(
							"session",
							target,
							"done",
							"已打开共享会话（可直接继续聊）",
							"Shared conversation opened (you can keep chatting here)",
						);
						return;
					}
					const text = `打开共享会话失败：这条对话仍在另一处（「${owner.title}」），请刷新后重试`;
					const textEn = `Failed to open the shared conversation: it is still held elsewhere ("${owner.title}"). Refresh and retry.`;
					progress?.("session", target, "error", text, textEn);
					options.notice("error", text, textEn);
				},
				(error) => {
					const message = error instanceof Error ? error.message : String(error);
					progress?.(
						"session",
						target,
						"error",
						`共享会话加载失败：${message}`,
						`Failed to open shared conversation: ${message}`,
					);
					options.notice("error", `打开共享会话失败：${message}`, `Failed to open shared conversation: ${message}`);
				},
			);
		}
		if (owner?.isStreaming) {
			options.notice(
				"warning",
				`该对话正在另一处运行中（「${owner.title}」），当前引擎不支持共享查看，无法在此打开。`,
				`This conversation is running in another window ("${owner.title}"), and this engine cannot open a shared view.`,
			);
			progress?.(
				"session",
				target,
				"error",
				`该对话正在另一处运行中（「${owner.title}」）`,
				`This conversation is running in another window ("${owner.title}")`,
			);
			options.frames.flush(false);
			return Promise.resolve();
		}
		if (owner) {
			options.notice(
				"info",
				`该对话在另一处也开着（「${owner.title}」），当前引擎不支持共享查看，已尝试在本页同时打开。`,
				`This conversation is also open in another window ("${owner.title}"). This engine cannot open a shared view, so it was opened here as well.`,
			);
		}
		return openTarget(target, rebind, cwd);
	}
}

import { resolve } from "node:path";
import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { ConversationId } from "../../contracts/ids.js";
import type { SettingsStorePort } from "../../contracts/settings-store.js";
import type { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";
import { ownerCwdOf } from "../../session-search.js";
import type { RebindFrames } from "./rebind.js";

export interface ConversationPinState {
	pinned: boolean;

	prompted?: boolean;
}

export class ConversationPinIndex {
	private readonly byConversation = new Map<ConversationId, ConversationPinState>();

	stateOf(id: ConversationId): ConversationPinState | undefined {
		return this.byConversation.get(id);
	}

	isPinned(id: ConversationId): boolean {
		return this.byConversation.get(id)?.pinned === true;
	}

	setPinned(id: ConversationId, pinned: boolean): void {
		const current = this.byConversation.get(id) ?? { pinned: false };
		this.byConversation.set(id, { ...current, pinned });
	}

	markPrompted(id: ConversationId): void {
		const current = this.byConversation.get(id) ?? { pinned: false };
		if (current.prompted) return;
		this.byConversation.set(id, { ...current, prompted: true });
	}

	retain(ids: ReadonlySet<ConversationId>): void {
		for (const id of this.byConversation.keys()) if (!ids.has(id)) this.byConversation.delete(id);
	}
}

export function mergePinState(memory: ConversationPinState | undefined, storedPinned: boolean): ConversationPinState {
	const pinned = memory?.pinned ?? storedPinned;
	return {
		pinned,
		...(memory?.prompted ? { prompted: true } : {}),
	};
}

export interface SessionPinsOptions {
	registry: ConversationRegistry<Conversation>;

	store?: () => SettingsStorePort | undefined;
	frames: RebindFrames;
	cwd(): string;
	notice(level: "info" | "warning" | "error", text: string, textEn: string): void;

	refreshSessionsFor?(cwd: string): Promise<void> | void;

	pins?: ConversationPinIndex;

	pushConversations?(): void;
}

export interface SessionPinsHandlers {
	pinSession(path: string, pinned: boolean): Promise<void>;
	setConversationPinned(id: string, pinned: boolean): Promise<void>;
}

export function createSessionPins(options: SessionPinsOptions): SessionPinsHandlers {
	const pins = options.pins ?? new ConversationPinIndex();
	const storeOf = (what: string): SettingsStorePort => {
		const store = options.store?.();
		if (!store) throw new CoreEngineNotReadyError(what);
		return store;
	};

	const pin = async (store: SettingsStorePort, sessionFile: string, pinned: boolean): Promise<void> => {

		const pinCwd = (await ownerCwdOf(sessionFile)) ?? options.cwd();
		store.setSessionPinned(pinCwd, resolve(sessionFile), pinned);
		await options.refreshSessionsFor?.(pinCwd);
		options.frames.pushSessions?.();
		options.frames.flush(false);
	};

	const syncMemory = (sessionFile: string, pinned: boolean): void => {
		const target = resolve(sessionFile);
		for (const conv of options.registry.list()) {
			if (!conv.meta.sessionFile || resolve(conv.meta.sessionFile) !== target) continue;
			pins.setPinned(conv.id, pinned);
		}
		options.pushConversations?.();
	};

	return {
		pinSession(path: string, pinned: boolean): Promise<void> {
			const store = storeOf("pinSession");
			const target = resolve(path);
			return pin(store, target, pinned)
				.then(() => syncMemory(target, pinned))
				.catch((error: unknown) => {
					const message = (error as Error).message;
					options.notice("error", `置顶会话失败：${message}`, `Failed to pin session: ${message}`);
				});
		},

		async setConversationPinned(id: string, pinned: boolean): Promise<void> {
			const store = storeOf("setConversationPinned");
			const conversation = options.registry.get(id);
			if (!conversation) {
				options.notice("warning", "该对话不存在或已关闭", "This conversation does not exist or is already closed");
				return;
			}
			if (conversation.meta.kind === "subagent") {
				options.notice(
					"info",
					"子代理对话始终保留在运行列表，无需钉住",
					"Subagent chats always stay in the running list — no need to pin",
				);
				return;
			}
			const sessionFile = conversation.meta.sessionFile;
			if (!sessionFile) {
				options.notice(
					"warning",
					"该对话还没有会话记录，先发一条消息再钉住",
					"This conversation has no transcript yet — send a message before pinning it",
				);
				return;
			}
			if (pinned === pins.isPinned(id)) {

				options.pushConversations?.();
				return;
			}
			try {

				await pin(store, resolve(sessionFile), pinned);
				pins.setPinned(id, pinned);
				options.pushConversations?.();
				options.notice(
					"info",
					pinned
						? `已钉住对话「${conversation.meta.title}」，切换其他对话不会将它移出运行列表`
						: `已取消钉住对话「${conversation.meta.title}」，下次切换离开时按常规规则处理`,
					pinned
						? `Pinned "${conversation.meta.title}" — switching away keeps it in the running list`
						: `Unpinned "${conversation.meta.title}" — it will be handled by the usual rules on the next switch`,
				);
			} catch (error) {
				const message = (error as Error).message;
				options.notice("error", `置顶会话失败：${message}`, `Failed to pin session: ${message}`);
			}
		},
	};
}

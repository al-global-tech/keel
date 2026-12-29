import type { BotChatPort, BotChatTarget } from "../../contracts/bots.js";
import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";
import { pickBotChatConversation, sameWorkspace, type BotChatConversationRef } from "./refs.js";

export interface BotChatDispatch {
	emitNotice(level: "info" | "warning" | "error", text: string, textEn?: string): void;

	setCwd(path: string): Promise<void>;
	switchConversation(id: string): Promise<void>;

	switchSession(path: string): Promise<void>;
	newChat(
		preset?: string,
		ephemeral?: boolean,
		onReady?: (id: string) => void,
		independent?: boolean,
		botId?: string,
	): Promise<boolean | void>;
	flushSnapshot(forceFull?: boolean): void;
	pushSettings?(): void;
	pushConversations?(): void;
}

export interface BotChatDeps {

	registry: ConversationRegistry<Conversation>;
	dispatch(): BotChatDispatch;

	bots?: () => BotChatPort | undefined;

	cwd(): string;

	isBlocked?(): boolean;
}

export interface BotChatHandlers {
	openBotChat(botId: string, opts?: { fresh?: boolean }): Promise<boolean>;

	botIdOf(conversationId: string): string | undefined;
}

const UNAVAILABLE_TEXT = "这个智能体已不可用（被删除或停用），请到设备中心确认后再试。";
const UNAVAILABLE_TEXT_EN = "This agent is unavailable (deleted or disabled). Check the device center and retry.";

export function createBotChatHandlers(deps: BotChatDeps): BotChatHandlers {

	const bindings = new Map<string, string>();

	const notice = (level: "info" | "warning" | "error", text: string, textEn: string): void => {
		deps.dispatch().emitNotice(level, text, textEn);
	};

	const activeId = (): string | undefined => deps.registry.activeId() || undefined;

	const refs = (): BotChatConversationRef[] =>
		deps.registry.list().map((conv) => ({
			id: conv.id,
			cwd: conv.meta.cwd,
			botId: bindings.get(conv.id),
			isSubagent: conv.meta.kind === "subagent",
			nativeCli: conv.meta.kind === "cli" ? true : undefined,
			transferring: !conv.acceptsTurns,
			lastActiveAt: conv.meta.lastActiveAt,
		}));

	const ensureWorkspace = async (target: BotChatTarget): Promise<boolean> => {
		if (sameWorkspace(deps.cwd(), target.cwd)) return true;
		try {
			await deps.dispatch().setCwd(target.cwd);
		} catch (error) {

			notice(
				"error",
				`无法切换到智能体的工作目录：${target.cwd}（${(error as Error).message}）。请确认目录存在，或到设备中心修改 Bot 的工作目录。`,
				`Could not switch to the agent workspace: ${target.cwd} (${(error as Error).message}). Check that it exists, or edit the Bot workspace in the device center.`,
			);
			return false;
		}
		if (sameWorkspace(deps.cwd(), target.cwd)) return true;
		notice(
			"error",
			`无法切换到智能体的工作目录：${target.cwd}。请确认目录存在，或到设备中心修改 Bot 的工作目录。`,
			`Could not switch to the agent workspace: ${target.cwd}. Check that it exists, or edit the Bot workspace in the device center.`,
		);
		return false;
	};

	const reopen = async (port: BotChatPort, target: BotChatTarget): Promise<boolean | undefined> => {
		const open = pickBotChatConversation(
			refs().filter((conv) => sameWorkspace(conv.cwd, target.cwd)),
			target.id,
			activeId(),
		);
		if (open) {
			if (open.id !== activeId()) await deps.dispatch().switchConversation(open.id);
			else {

				deps.dispatch().pushSettings?.();
				deps.dispatch().flushSnapshot();
			}

			const conv = deps.registry.get(open.id);
			if (conv && target.name) conv.setBot(target.id, target.name);
			await port.rebindIfStale?.(open.id, target.id, target);
			return true;
		}
		const latest = port.latestTranscript(target.id, target.cwd);
		if (!latest) return undefined;
		await deps.dispatch().switchSession(latest);
		const opened = activeId() ?? deps.registry.bySessionFile(latest)?.id;
		if (!opened) return false;
		bindings.set(opened, target.id);
		const conv = deps.registry.get(opened);
		if (conv && target.name) conv.setBot(target.id, target.name);
		await port.rebindIfStale?.(opened, target.id, target);
		deps.dispatch().flushSnapshot();
		deps.dispatch().pushConversations?.();
		return true;
	};

	const run = async (port: BotChatPort, botId: string, fresh: boolean): Promise<boolean> => {
		if (deps.isBlocked?.()) return false;
		let target: BotChatTarget | undefined;
		try {
			target = botId ? await port.resolve(botId) : undefined;
		} catch (error) {
			notice(
				"error",
				`无法打开私聊：读不到智能体配置（${(error as Error).message}）`,
				`Could not open the private chat: the agent configuration is unavailable (${(error as Error).message})`,
			);
			return false;
		}
		if (!target) {

			notice("error", UNAVAILABLE_TEXT, UNAVAILABLE_TEXT_EN);
			return false;
		}
		if (!(await ensureWorkspace(target))) return false;
		if (!fresh) {
			const reopened = await reopen(port, target);
			if (reopened !== undefined) return reopened;
		}
		try {
			const created = await deps.dispatch().newChat(undefined, false, undefined, true, target.id);
			if (created === false) return false;
			const opened = activeId();
			if (opened) {
				bindings.set(opened, target.id);
				const createdConv = deps.registry.get(opened);
				if (createdConv && target.name) createdConv.setBot(target.id, target.name);
			}
			return true;
		} catch (error) {
			notice(
				"error",
				`无法打开私聊：${(error as Error).message}`,
				`Could not open the private chat: ${(error as Error).message}`,
			);
			return false;
		}
	};

	return {

		openBotChat(botId: string, opts?: { fresh?: boolean }): Promise<boolean> {
			const port = deps.bots?.();
			if (!port) throw new CoreEngineNotReadyError("openBotChat");
			return run(port, (botId ?? "").trim(), opts?.fresh === true);
		},
		botIdOf: (conversationId: string) => bindings.get(conversationId),
	};
}

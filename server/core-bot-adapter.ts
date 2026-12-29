import type { BotChatPort, BotChatTarget } from "./core/runtime/contracts/bots.js";
import { agentBotToolAvailable, makeAgentBotTool } from "./device-center/bot-creation-tool.js";
import { deviceTaskToolFace } from "./device-center/bot-tool-face.js";
import {
	BOT_CHAT_ENTRY,
	BOT_EXECUTION_ENTRY,
	botChatSessionDir,
	createBotChatCapability,
	decideTranscriptBotBinding,
	latestBotChatTranscript,
	readBotChatBinding,
	readBotExecutionAnchor,
	readTranscriptBotIdentity,
	resolveBotChatBot,
} from "./device-center/bot-chat.js";

export function createCoreBotChat(input: { agentDir: string }): BotChatPort {
	return {
		async resolve(botId: string): Promise<BotChatTarget | undefined> {
			const bot = await resolveBotChatBot(botId);
			if (!bot) return undefined;
			return { id: bot.id, name: bot.name, cwd: bot.cwd, revision: bot.revision, model: bot.model };
		},
		latestTranscript: (botId: string, cwd: string) => latestBotChatTranscript(input.agentDir, botId, cwd),
		sessionDir: (botId: string) => botChatSessionDir(input.agentDir, botId),
		resolveTranscriptBot: (sessionFile: string) => readTranscriptBotIdentity(sessionFile),

		toolFace: (toolInput) => deviceTaskToolFace(toolInput),

		prepareChat: async (botId) => {
			await createBotChatCapability(botId);
		},

		creationTool: () => (agentBotToolAvailable() ? makeAgentBotTool() : undefined),
		async bindTranscriptSession(bindInput) {
			let botId = bindInput.botId;
			const executionAnchor = readBotExecutionAnchor(bindInput.entries as any);
			const chatAnchor = readBotChatBinding(bindInput.entries as any);
			if (!botId && chatAnchor) {
				botId = chatAnchor.botId;
			}
			let created: Awaited<ReturnType<typeof createBotChatCapability>> | undefined;
			if (botId) {
				created = await createBotChatCapability(botId);
			}
			const decision = decideTranscriptBotBinding({
				execution: executionAnchor,
				chat: chatAnchor,
				current: created ? { id: created.bot.id, revision: created.bot.revision } : undefined,
			});
			if (decision.action === "reject") {
				throw new Error(
					decision.reason === "orphan"
						? "Bot execution transcripts cannot be resumed as ordinary sessions"
						: decision.reason === "owner"
							? "Bot execution transcript ownership does not match the active capability"
							: "Bot execution transcript was authorized for a different Bot revision",
				);
			}
			if (decision.action === "degrade") {
				return {
					readOnly: true,
					warningNotice: {
						text: "这个智能体已停用或删除：这条私聊只能查看历史，不能接着对话。",
						textEn: "This agent is disabled or deleted: this chat is read-only and cannot be resumed.",
					},
				};
			}
			if (created) {
				const { bot, capability } = created;
				let fixedModel: { provider: string; modelId: string } | undefined;
				try {
					fixedModel = capability.captureModel(bindInput.fallbackModel);
				} catch {}
				const revision = bot.revision;
				const rebind = decision.action === "rebind";
				if (!executionAnchor || rebind) {
					bindInput.appendCustomEntry(BOT_EXECUTION_ENTRY, { botId: bot.id, revision });
				}
				if (chatAnchor?.botId !== bot.id || rebind) {
					bindInput.appendCustomEntry(BOT_CHAT_ENTRY, {
						botId: bot.id,
						revision,
						name: bot.name,
					});
				}
				return {
					bot: { id: bot.id, name: bot.name, revision },
					model: fixedModel,
				};
			}
			return {};
		},
		async rebindIfStale(_conversationId, _botId, _target) {

		},
	};
}

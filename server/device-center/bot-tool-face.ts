import type { BotToolFace } from "../core/runtime/contracts/bots.js";
import { getBotChatExecutionCapability, refreshBotChatMemory } from "./bot-chat.js";
import { getBotExecution, isBotExecutionRegistered, type BotExecutionCapability } from "./bot-execution.js";
import { makeDeviceCollabTool } from "./collab-tool.js";
import { makeBotMemoryTool } from "../bot-memory-tool.js";

function faceForCapability(capability: BotExecutionCapability, includeCollab: boolean): BotToolFace {
	return {
		allows(name) {

			try {
				capability.assertActive();
			} catch {
				return false;
			}
			return capability.allowsToolRegistration(name);
		},
		tools() {

			const memory = capability.memoryRoot
				? makeBotMemoryTool({
						root: capability.memoryRoot,
						botId: capability.bot.id,
						...(capability.memoryQuota ? { quota: capability.memoryQuota } : {}),
						onChanged: () => {
							void refreshBotChatMemory(capability.bot.id);
						},
					})
				: undefined;
			return [...(memory ? [memory] : []), ...(includeCollab ? [makeDeviceCollabTool()] : [])];
		},
	};
}

export function deviceTaskToolFace(input: { clientId: string; botId?: string }): BotToolFace | undefined {

	if (isBotExecutionRegistered(input.clientId)) {
		const capability = getBotExecution(input.clientId);
		return capability ? faceForCapability(capability, true) : undefined;
	}
	if (input.botId) {
		const capability = getBotChatExecutionCapability(input.botId);
		return capability ? faceForCapability(capability, false) : undefined;
	}
	return undefined;
}

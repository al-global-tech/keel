import { randomUUID } from "node:crypto";
import type { DiscoveredSkill } from "../skill-discovery.js";
import {
	createAttachmentUiMessages,
	formatPromptWithSkills,
	materializeUploads,
	scanAtMentions,
} from "./universal-attachments.js";
import { materializeAttachmentHashes } from "../attachment-hash-materialize.js";
import type { PromptAttachment } from "../../shared/protocol.js";
import type { SteerOutcome } from "./driver-base.js";
import type { UniversalSessionStore } from "./session-store.js";
import type { ActiveUniversalTurn } from "./turn-plan.js";

export interface TurnSteerHost {
	clientId: string;
	dataDir: string;
	activeTurns: Map<string, ActiveUniversalTurn>;
	collectSkills: (cwd: string) => Promise<DiscoveredSkill[]>;
	currentModel: () => string;
	store: UniversalSessionStore;
	clearDraft: (conversationId: string) => void;
	flushAssistantStretch: (turn: ActiveUniversalTurn) => void;
	emitConversations: () => void;
	flushSnapshot: () => void;
}

export async function steerActiveTurn(
	host: TurnSteerHost,
	turn: ActiveUniversalTurn,
	text: string,
	attachments?: PromptAttachment[],
	clientId?: string,
): Promise<boolean> {
	const conv = turn.conv;
	turn.steeringInFlight = true;
	try {
		let finalPrompt: string;
		let effectiveAttachments: ReturnType<typeof materializeUploads>;
		try {
			const availableSkills = await host.collectSkills(turn.cwd);
			if (host.activeTurns.get(conv.id) !== turn) return false;

			if (turn.driver.steerPreempts && turn.pendingToolCalls > 0) return false;
			const scanResult = scanAtMentions(text, turn.cwd, availableSkills, attachments ?? []);
			const hashResolved = await materializeAttachmentHashes(attachments ?? [], {
				clientId: host.clientId,
				dataDir: host.dataDir,
				maxInlineImageBytes: turn.driver.maxInlineImageBytes,
			});
			if (host.activeTurns.get(conv.id) !== turn) return false;
			effectiveAttachments = materializeUploads([...hashResolved, ...scanResult.detectedAttachments], {
				clientId: host.clientId,
				dataDir: host.dataDir,
				maxInlineImageBytes: turn.driver.maxInlineImageBytes,
			});
			finalPrompt = formatPromptWithSkills(text, scanResult.detectedSkills);
		} catch {
			return false;
		}
		let outcome: SteerOutcome;
		try {
			outcome = await turn.driver.steer(finalPrompt, effectiveAttachments);
		} catch {
			return false;
		}
		if (outcome !== "injected") {

			if (outcome === "unsupported") host.flushSnapshot();
			return false;
		}

		const turnStillLive = host.activeTurns.get(conv.id) === turn;

		host.flushAssistantStretch(turn);
		const now = Date.now();
		conv.messages.push({
			id: `u-${now}-${randomUUID()}`,
			...(clientId ? { clientId } : {}),
			role: "user",
			content: [{ type: "text", text }],
			timestamp: now,
		});
		if (effectiveAttachments.length > 0) {
			for (const card of createAttachmentUiMessages(effectiveAttachments, now)) conv.messages.push(card);
		}
		conv.updatedAt = now;
		if (!conv.isEphemeral) void host.store.saveConversation(turn.cwd, conv).catch(() => undefined);
		host.clearDraft(conv.id);
		host.emitConversations();
		if (turnStillLive) {
			turn.streamingMessage = {
				id: `a-${now}-${randomUUID()}`,
				role: "assistant",
				content: [],
				timestamp: now,
				model: host.currentModel(),
			};
		}
		host.flushSnapshot();
		return true;
	} finally {
		turn.steeringInFlight = false;
	}
}

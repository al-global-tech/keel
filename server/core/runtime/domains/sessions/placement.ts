import type { Conversation } from "../../kernel/conversation/index.js";
import type { TranscriptPlacement } from "../../contracts/transcript.js";

export interface TranscriptPlacementEnv {

	botSessionDir?(botId: string): string | undefined;
}

export type { TranscriptPlacement };

export function transcriptPlacementOf(conv: Conversation, env: TranscriptPlacementEnv = {}): TranscriptPlacement {

	if (conv.ephemeral && conv.meta.sessionFile === undefined) return { kind: "memory" };
	const botId = conv.meta.kind === "bot" ? conv.meta.botId : undefined;
	if (botId) return { kind: "dir", dir: env.botSessionDir?.(botId) };

	if (typeof conv.meta.sessionDir === "string" && conv.meta.sessionDir.trim())
		return { kind: "dir", dir: conv.meta.sessionDir.trim() };
	return { kind: "dir" };
}

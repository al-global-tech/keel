import type { Conversation } from "../../kernel/conversation/index.js";

export type TurnGateState = "open" | "compacting" | "closed";

export function turnGateOf(conv: Pick<Conversation, "acceptsTurns" | "compaction">): TurnGateState {
	if (!conv.acceptsTurns) return "closed";
	return conv.compaction ? "compacting" : "open";
}

export class TurnGatedError extends Error {
	readonly code = "turn_gated";

	constructor(
		readonly conversationId: string,
		readonly reason = "compaction",
	) {
		super(
			`Cannot run a turn: conversation ${conversationId} is compacting (${reason}). Queue the input and retry when the gate opens.`,
		);
		this.name = "TurnGatedError";
	}
}

export function isCompactionRejection(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error ?? "");
	return /compaction is in progress/i.test(message);
}

import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { promptSession, steerSession } from "../../session-turns.js";

export interface QueueSession {
	clearQueue(): { steering: string[]; followUp: string[] };
	steer(text: string): Promise<void>;
	followUp(text: string): Promise<void>;
}

export function queueSessionOf(session: unknown): QueueSession | undefined {
	const s = session as AgentSession | undefined;
	if (!s?.clearQueue) return undefined;
	return {
		clearQueue: () => s.clearQueue(),
		steer: (text) => steerSession(s, text),
		followUp: (text) => promptSession(s, text, { deliverAs: "followUp" }),
	};
}

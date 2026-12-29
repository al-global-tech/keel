import type { ClientId, ConversationId, SessionFile } from "../../contracts/ids.js";
import type { ConversationAgentProfile } from "../../contracts/agent-profile.js";

export type ConversationKind = "user" | "subagent" | "child" | "cli" | "scheduled" | "bot";

export type ConversationPhase = "idle" | "running" | "retiring" | "retired";

export interface ConversationMeta {
	id: ConversationId;
	clientId: ClientId;
	cwd: string;
	title: string;

	kind: ConversationKind;
	createdAt: number;

	lastActiveAt: number;

	lastEditedAt?: number;
	parentId?: ConversationId;
	sessionFile?: SessionFile;

	sessionDir?: string;

	ephemeral?: boolean;
	botId?: string;
	botName?: string;

	channel?: string;

	agentProfile?: ConversationAgentProfile;
	readOnly?: boolean;
}

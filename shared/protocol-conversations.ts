import type { ModelErrorReport } from "./model-error-types.js";
import type { NativeCliConversation } from "./protocol-native-cli.js";
import type { EngineId } from "./protocol.js";

export interface ConversationSummary {
	engine?: EngineId;
	nativeCli?: NativeCliConversation;
	independent?: boolean;
	id: string;
	title: string;
	cwd: string;
	messageCount: number;
	isStreaming: boolean;
	completionPending?: boolean;
	isSubagent: boolean;

	handoffFrom?: { conversationId: string; engine: string };

	readOnly?: boolean;
	agentPreset?: string;
	presetLocked?: boolean;

	botId?: string;
	botName?: string;
	error?: string;

	errorInfo?: ModelErrorReport;
	canceled?: boolean;

	subagentVerdict?: "pass" | "partial" | "unverified" | "blocked";
	parentId?: string;
	model?: string;
	thinkingLevel?: string;
	sessionId?: string;
	sessionFile?: string;
	hasQuestion?: boolean;
	questionId?: string;
	questionTitle?: string;
	isEphemeral?: boolean;

	subagentChild?: boolean;
	pinned?: boolean;
	hasUserTerminals?: boolean;
	forkFrom?: {
		conversationId: string;
		messageId?: string;
		title?: string;
	};

	forked?: true;

	modified?: number;

	editedAt?: number;

	channel?: string;
}

export interface ElsewhereRunning {

	engine?: EngineId;

	channel?: string;
	independent?: boolean;
	forked?: boolean;
	title: string;
	cwd: string;
	isStreaming: boolean;
	sessionFile?: string;
	owner?: string;
	convId?: string;

	sessionId?: string;
	hasQuestion?: boolean;
	questionTitle?: string;
	pseudo?: boolean;
	ownerOffline?: boolean;

	isSubagent?: boolean;

	parentId?: string;

	parentSessionKey?: import("./session.js").SessionKey;
}

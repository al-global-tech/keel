import { DEFAULT_CONV_TITLE } from "../../agent-formatters.js";
import type { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";

export interface DisplaceRetainFacts {

	isSubagent?: boolean;

	nativeCli?: boolean;

	hasLiveChildConversation?: boolean;

	keepsFinished?: boolean;

	started?: boolean;

	pinned?: boolean;

	reviewing?: boolean;

	wizardRunning?: boolean;

	promptInFlight?: boolean;

	streaming?: boolean;

	compacting?: boolean;

	openTerminals?: number;

	promptedSinceActive?: boolean;

	hasActiveSubagentRun?: boolean;

	hasPendingWake?: boolean;

	hasRunningBackgroundTask?: boolean;
}

export function shouldRetainOnDisplace(facts: DisplaceRetainFacts): boolean {

	if (facts.isSubagent === true || facts.nativeCli === true) return true;

	if (facts.hasLiveChildConversation === true) return true;

	if (facts.keepsFinished === true && facts.started === true) return true;

	if (facts.pinned === true) return true;
	if (facts.reviewing === true || facts.wizardRunning === true) return true;
	if (facts.promptInFlight === true) return true;
	if (facts.streaming === true || facts.compacting === true) return true;
	if ((facts.openTerminals ?? 0) > 0) return true;
	if (facts.hasActiveSubagentRun === true) return true;
	if (facts.hasPendingWake === true) return true;
	if (facts.hasRunningBackgroundTask === true) return true;

	if (facts.promptedSinceActive === true) return true;
	return false;
}

export interface RetainEnv {

	nativeCli?(conversation: Conversation): boolean | undefined;

	started?(conversation: Conversation): boolean | undefined;

	keepsFinished?(): boolean | undefined;

	pinned?(conversation: Conversation): boolean | undefined;

	promptedSinceActive?(conversation: Conversation): boolean | undefined;

	reviewing?(conversation: Conversation): boolean | undefined;

	wizardRunning?(conversation: Conversation): boolean | undefined;

	promptInFlight?(conversation: Conversation): boolean | undefined;

	compacting?(conversation: Conversation): boolean | undefined;

	openTerminals?(conversation: Conversation): number | undefined;

	hasActiveSubagentRun?(conversation: Conversation): boolean | undefined;

	hasPendingWake?(conversation: Conversation): boolean | undefined;

	hasRunningBackgroundTask?(conversation: Conversation): boolean | undefined;

	streaming?(conversation: Conversation): boolean | undefined;
}

export function retainFactsOf(
	registry: ConversationRegistry<Conversation>,
	conversation: Conversation,
	env: RetainEnv = {},
): DisplaceRetainFacts {
	const liveChild = registry
		.list()
		.some((other) => other.meta.parentId === conversation.id && other.phase !== "retired");
	return {
		isSubagent: conversation.meta.kind === "subagent",
		nativeCli: conversation.meta.kind === "cli" || env.nativeCli?.(conversation) === true,
		hasLiveChildConversation: liveChild,
		keepsFinished: conversation.ephemeral || env.keepsFinished?.() === true,
		started: conversation.meta.title !== DEFAULT_CONV_TITLE || env.started?.(conversation) === true,
		pinned: env.pinned?.(conversation) === true,
		promptedSinceActive: env.promptedSinceActive?.(conversation) === true,
		reviewing: env.reviewing?.(conversation) === true,
		wizardRunning: env.wizardRunning?.(conversation) === true,
		promptInFlight: env.promptInFlight?.(conversation) === true,

		streaming: conversation.phase === "running" || env.streaming?.(conversation) === true,
		compacting: env.compacting?.(conversation) === true,
		openTerminals: env.openTerminals?.(conversation) ?? 0,
		hasActiveSubagentRun: env.hasActiveSubagentRun?.(conversation) === true,
		hasPendingWake: env.hasPendingWake?.(conversation) === true,
		hasRunningBackgroundTask: env.hasRunningBackgroundTask?.(conversation) === true,
	};
}

export function createRetainOnDisplace(
	registry: ConversationRegistry<Conversation>,
	env: RetainEnv = {},
): (conversation: Conversation) => boolean {
	return (conversation) => shouldRetainOnDisplace(retainFactsOf(registry, conversation, env));
}

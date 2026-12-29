import type { ConversationId } from "../../contracts/ids.js";
import type { TurnCapableSession } from "../../contracts/session.js";
import type { PlanStep, ServerMessage } from "../../../../../shared/protocol.js";
import { Conversation } from "../../kernel/conversation/index.js";
import { newConversationId } from "../../kernel/conversation/new-id.js";

export interface GoalRunSessionHost {
	ensure(conversation: Conversation): Promise<{ session: TurnCapableSession } | undefined>;
	get(conversationId: string): { session: TurnCapableSession } | undefined;
	close(conversationId: string): void;
}

export interface GoalRunTurnHost {
	start(conversation: Conversation, session: TurnCapableSession, text: string): Promise<unknown>;
}

export interface GoalRunRuntimeHost {
	readonly clientId: string;
	readonly registry: GoalRunConversationHost;
	readonly turns: GoalRunTurnHost;
	readonly publisher: { request(): void };
	readonly cwd: string;
	activeConversationId(): string | undefined;

	pushConversations?(): void;
}

export interface GoalRunConversationHost {
	add(conversation: Conversation): unknown;
	get(conversationId: string): Conversation | undefined;
	remove(conversationId: string): unknown;
	activeId(): ConversationId | "";
}

export interface GoalRunSinks {
	clientId: string;

	emit(msg: ServerMessage): void;
	flushSnapshot(): void;

	isDisposed(): boolean;
	getLang(): string;

	activeConversationId(): string | undefined;

	cwd(): string;

	openChild(input: { parentId: string; title: string; cwd: string }): { id: string; cwd: string };

	closeChild(conversationId: string): void;

	hasChild(conversationId: string): boolean;

	conversationCwd(conversationId: string): string | undefined;

	runTurn(conversationId: string, text: string): Promise<void>;

	abortTurn(conversationId: string): Promise<void>;

	lastAssistantText(conversationId: string): string;

	setModel(conversationId: string, provider: string, modelId: string): Promise<boolean>;

	setPlan?(conversationId: string, steps: PlanStep[]): void;
}

export interface GoalRunSinksInput {
	runtime: GoalRunRuntimeHost;
	sessions: GoalRunSessionHost;

	resolveModel(provider: string, modelId: string): Promise<unknown>;
	emit(msg: ServerMessage): void;
	isDisposed(): boolean;
	getLang(): string;
	setPlan?(conversationId: string, steps: PlanStep[]): void;
}

export function createGoalRunSinks(input: GoalRunSinksInput): GoalRunSinks {
	const { clientId, registry, turns, publisher } = input.runtime;
	const { sessions } = input;
	const sinks: GoalRunSinks = {
		clientId,
		emit: input.emit,
		flushSnapshot: () => publisher.request(),
		isDisposed: input.isDisposed,
		getLang: input.getLang,
		activeConversationId: () => input.runtime.activeConversationId(),
		cwd: () => input.runtime.cwd,
		openChild: (child) => {

			const conversation = new Conversation({
				id: newConversationId(),
				clientId,
				kind: "user",
				createdAt: Date.now(),
				title: child.title,
				parentId: child.parentId,
				cwd: child.cwd,
			});
			registry.add(conversation);
			input.runtime.pushConversations?.();
			return { id: conversation.id, cwd: conversation.meta.cwd };
		},
		closeChild: (conversationId) => {
			sessions.close(conversationId);
			const conversation = registry.get(conversationId);
			if (!conversation) return;
			if (conversation.acceptsTurns) conversation.retire();
			conversation.finishRetire();
			registry.remove(conversationId);

			input.runtime.pushConversations?.();
		},
		hasChild: (conversationId) => registry.get(conversationId)?.acceptsTurns ?? false,
		conversationCwd: (conversationId) => registry.get(conversationId)?.meta.cwd,
		runTurn: async (conversationId, text) => {
			const conversation = registry.get(conversationId);
			if (!conversation) throw new Error(`goal conversation ${conversationId} is gone`);
			const opened = await sessions.ensure(conversation);
			if (!opened) throw new Error(`goal conversation ${conversationId} has no session`);
			await turns.start(conversation, opened.session, text);
		},
		abortTurn: async (conversationId) => {
			await sessions.get(conversationId)?.session.abort?.();
		},
		lastAssistantText: (conversationId) => sessions.get(conversationId)?.session.getLastAssistantText?.() ?? "",
		setModel: async (conversationId, provider, modelId) => {

			const model = await input.resolveModel(provider, modelId);
			if (!model) return false;
			const conversation = registry.get(conversationId);
			if (!conversation) return false;
			const opened = await sessions.ensure(conversation);
			if (!opened?.session.setModel) return false;
			await opened.session.setModel(model);
			return true;
		},
	};
	if (input.setPlan) sinks.setPlan = input.setPlan;
	return sinks;
}

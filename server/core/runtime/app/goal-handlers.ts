import { join } from "node:path";
import type { ClientId } from "../contracts/ids.js";
import type { ChatModePort, GoalRunPortFactory } from "../contracts/goals.js";
import type { TransportPort } from "../contracts/ports.js";
import type { SettingsStorePort } from "../contracts/settings-store.js";
import type { Conversation, ConversationRegistry } from "../kernel/conversation/index.js";
import { PlanStore, createGoalHandlers, type GoalHandlers } from "../domains/goals/index.js";
import type { SessionRegistry } from "./session-registry.js";

export interface GoalHostPorts {

	readonly goalRun?: GoalRunPortFactory;

	readonly chatMode?: () => ChatModePort | undefined;

	readonly plans?: () => PlanStore | undefined;
}

export interface GoalRuntimeOptions extends GoalHostPorts {
	readonly clientId: ClientId;
	readonly transport: TransportPort;
	readonly sessions?: SessionRegistry;
	readonly stateStore?: () => SettingsStorePort | undefined;
}

export interface GoalHandlerBindings {
	options: GoalRuntimeOptions;
	registry: ConversationRegistry<Conversation>;

	openConversation(): string;

	feed(promptText: string): Promise<void>;
	flushSnapshot(): void;

	chatMode?: () => ChatModePort | undefined;
}

export type { GoalHandlers };

export function createPlanStoreFor(dataDir: string | undefined): PlanStore | undefined {
	return dataDir ? new PlanStore({ file: join(dataDir, "plans.json") }) : undefined;
}

export function createGoalHandlersFor(bindings: GoalHandlerBindings): GoalHandlers {

	const chatMode = bindings.chatMode ?? bindings.options.chatMode;

	let ownPlans: PlanStore | undefined;
	let ownPlansResolved = false;
	const planStore = (): PlanStore | undefined => {
		if (bindings.options.plans) return bindings.options.plans();
		if (!ownPlansResolved) {
			ownPlansResolved = true;
			ownPlans = createPlanStoreFor(bindings.options.stateStore?.()?.dataDir);
		}
		return ownPlans;
	};

	return createGoalHandlers({
		plans: planStore,
		prefs: bindings.options.stateStore,
		clientId: bindings.options.clientId,
		activeConversationId: () => bindings.registry.activeId() || undefined,
		sessionIdOf: (conversationId) => bindings.options.sessions?.get(conversationId)?.session.sessionId,
		emit: (msg) => bindings.options.transport.send(msg),
		flushSnapshot: bindings.flushSnapshot,
		openConversation: bindings.openConversation,
		feed: bindings.feed,
		...(bindings.options.goalRun ? { goalRun: bindings.options.goalRun } : {}),
		...(chatMode ? { chatMode } : {}),
	});
}

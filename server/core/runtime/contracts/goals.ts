import type { ClientMessage } from "../../../../shared/protocol.js";
import type { PlanStep } from "../../../../shared/protocol.js";
import type { ClientState } from "../projects-schema.js";

export type GoalPrefs = NonNullable<ClientState["goalPrefs"]>;

type Wire<T extends ClientMessage["type"]> = Omit<Extract<ClientMessage, { type: T }>, "type">;

export type GoalStartOptions = Omit<Wire<"set_goal">, "goal">;
export type GoalWizardOptions = Omit<Wire<"start_goal_wizard">, "text">;
export type GoalPrefsPatch = Wire<"set_goal_prefs">;

export interface GoalRunPort {
	setGoal(goal: string, opts?: GoalStartOptions): Promise<void>;
	clearGoal(conversationId?: string): Promise<void>;
	startGoalWizard(text: string, opts?: GoalWizardOptions): Promise<void>;

	onTurnSettled?(conversationId: string, outcome: "done" | "failed" | "aborted"): void;
}

export interface GoalRunHooks {
	setPlan?(conversationId: string, steps: PlanStep[]): void;
}

export type GoalRunPortFactory = (hooks?: GoalRunHooks) => GoalRunPort | undefined;

export interface ChatModePort {
	setPlanMode(enabled: boolean, conversationId?: string): Promise<void>;
	setDelegateMode(enabled: boolean, conversationId?: string): Promise<void>;

	restore?(conversationId?: string): void;
}

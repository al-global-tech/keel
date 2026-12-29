import type { GoalPrefs } from "./core/runtime/contracts/goals.js";
import { goalRoundBudget, type GoalRoundCounters } from "./goal-run-rounds.js";
import type { GoalHistoryEntry, GoalStatus } from "../shared/protocol.js";

export type GoalRole = "exec" | "review" | "wizard";
export type GoalPhase = "idle" | "executing" | "reviewing" | "wizard" | "blocked" | "pass";

export type GoalFinish = "pass" | "blocked" | "exhausted";
export type TurnOutcome = "done" | "failed" | "aborted";

export interface GoalChild {
	parentId: string;
	role: GoalRole;
	generation: number;
}

export interface GoalRun {
	parentId: string;
	cwd: string;
	goal: string;

	generation: number;
	phase: GoalPhase;
	round: number;
	budget: number;
	reviewModel: string | null;
	execModel: string | null;
	locked: boolean;
	maxRounds: number;
	materials?: string[];
	draft?: string;
	execId?: string;
	reviewId?: string;
	wizardId?: string;
	feedback: string;
	reviewAttempts: number;
	counters: GoalRoundCounters;
	history: GoalHistoryEntry[];
	status: string;
	statusEn: string;
	verdict: GoalStatus["verdict"];
	stopped: boolean;
}

export const WIZARD_MAX_STEPS = 6;

export function expectedPhaseOf(role: GoalRole): GoalPhase {
	return role === "exec" ? "executing" : role === "review" ? "reviewing" : "wizard";
}

export function createGoalRun(input: {
	parentId: string;
	cwd: string;
	goal: string;
	generation: number;
	phase: GoalPhase;
	prefs: GoalPrefs;
	materials?: string[];
	draft?: string;
	history?: GoalHistoryEntry[];
	status: string;
	statusEn: string;
}): GoalRun {
	return {
		parentId: input.parentId,
		cwd: input.cwd,
		goal: input.goal,
		generation: input.generation,
		phase: input.phase,
		round: 0,
		budget: input.phase === "wizard" ? 0 : goalRoundBudget(input.prefs),
		reviewModel: input.prefs.reviewModel,
		execModel: input.prefs.execModel ?? null,
		locked: input.prefs.locked,
		maxRounds: input.prefs.maxRounds,
		materials: input.materials,
		draft: input.draft,
		feedback: "",
		reviewAttempts: 0,
		counters: {},
		history: input.history ?? [],
		status: input.status,
		statusEn: input.statusEn,
		verdict: "pending",
		stopped: false,
	};
}

export function goalRunStatusOf(run: GoalRun): GoalStatus {
	return {
		conversationId: run.phase === "pass" ? null : run.parentId,
		goal: run.phase === "pass" ? null : run.goal,
		reviewModel: run.reviewModel,
		maxRounds: run.maxRounds,
		locked: run.locked,
		reviewing: run.phase === "reviewing",
		round: run.round,
		status: run.status,
		statusEn: run.statusEn,
		verdict: run.verdict,
		...(run.feedback ? { feedback: run.feedback } : {}),
		wizard: {
			active: run.phase === "wizard",
			draft: run.draft ?? "",
			model: null,
			step: 0,
			maxSteps: WIZARD_MAX_STEPS,
			status: run.phase === "wizard" ? run.status : "",
			...(run.phase === "wizard" ? { statusEn: run.statusEn } : {}),
		},
		phase: run.phase === "pass" || run.phase === "wizard" ? "idle" : run.phase,
		execModel: run.execModel,

		...(run.execId
			? { roles: { executor: { convId: run.execId, spawned: true, streaming: run.phase === "executing" } } }
			: {}),
		...(run.counters.goalUsage
			? { usage: { inputTokens: run.counters.goalUsage.input, outputTokens: run.counters.goalUsage.output } }
			: {}),
		...(run.history.length > 0 ? { history: [...run.history] } : {}),
	};
}

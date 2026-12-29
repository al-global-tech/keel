import type { SettleWakeReason } from "../../subagent-settle.js";
import type { SubagentEvidenceInput } from "../../subagent-evidence.js";
import type { LedgerEvent, LedgerRunRecord } from "../../subagent-ledger.js";
import type { SubagentSpawnExtra } from "../../subagent-security-gate.js";
import type {
	SubagentCompletionRecord,
	SubagentResumeResult,
	SubagentSnapshot,
	SubagentSteerReceipt,
	SubagentToolHost,
} from "../../subagents.js";
import type { QuestionAnswer, UiQuestion } from "../../../../../shared/protocol.js";
import type { SettleWaitResult, SubagentRegistry } from "./registry.js";

export interface SubagentSpawnSpec {
	prompt: string;
	type: string;
	cwd: string;
	templateName?: string;
	model?: string;
	parentId?: string;
	persist?: boolean;
	thinking?: string;
	notifyOnDone?: boolean | "manual";
	isolation?: string;
	extra?: SubagentSpawnExtra;
	signal?: AbortSignal;
}

export interface SubagentTemplateInfo {
	name: string;
	description: string;
	descriptionEn?: string;
	model?: string;
	thinkingLevel?: string;
}

export type SubagentScope = "all" | "subagent" | "persistent";

export interface SubagentSnapshotSource {
	get(id: string): SubagentSnapshot | undefined;
	list(scope?: SubagentScope): SubagentSnapshot[];
}

export interface SubagentHostInput {

	registry: SubagentRegistry;
	snapshots: SubagentSnapshotSource;
	spawn: (spec: SubagentSpawnSpec) => Promise<string>;
	stop: (id: string) => Promise<void>;
	fail?: (id: string, error: string) => Promise<void>;
	steer: (id: string, message: string) => Promise<SubagentSteerReceipt | void>;
	templates: () => SubagentTemplateInfo[];

	now: () => number;

	selfId?: () => string | undefined;

	aliasesOf?: (id: string) => string[];

	complete?: (
		convId: string,
		summary: string,
		evidence?: SubagentEvidenceInput,
	) => SubagentCompletionRecord | Promise<SubagentCompletionRecord>;

	ledger?: {
		list(opts?: { limit?: number; selfId?: string }): Promise<LedgerRunRecord[]>;
		read(runId: string): Promise<LedgerRunRecord | undefined>;
		events(runId: string, limit?: number): Promise<LedgerEvent[]>;
	};

	handoff?: (fromRunId: string, toRunId: string, payload: string) => Promise<void>;

	resume?: (selfId: string, runId: string, message?: string) => Promise<SubagentResumeResult>;

	dismiss?: (
		convId: string,
		opts?: { force?: boolean; includePersisted?: boolean },
	) => Promise<{ ok: boolean; reason?: string }>;

	consult?: {
		consultParent(selfId: string, questions: UiQuestion[], signal?: AbortSignal): Promise<unknown>;
		answerConsult(
			selfId: string,
			runId: string,
			requestId: string,
			answers?: QuestionAnswer[],
			message?: string,
		): unknown;
		escalateConsult(selfId: string, runId: string, requestId: string): unknown;
		pending(parentId: string): Array<{ runId: string; requestId: string; questions: UiQuestion[] }>;
	};
}

export function createSubagentToolHost(input: SubagentHostInput): SubagentToolHost {
	const parentIdOf = (snapshot: SubagentSnapshot): string | undefined =>
		snapshot.executionId ? (snapshot.parentExecutionId ?? snapshot.parentId) : snapshot.parentId;

	const convIdOf = (id: string): string => input.snapshots.get(id)?.convId ?? id;

	const sameId = (a: string | undefined, b: string | undefined): boolean => {
		if (a === b) return true;
		if (!a || !b || typeof input.aliasesOf !== "function") return false;
		try {
			return input.aliasesOf(a).includes(b) || input.aliasesOf(b).includes(a);
		} catch {
			return false;
		}
	};

	const belongsTo = (forSelfId: string): ((snapshot: SubagentSnapshot) => boolean) => {
		const index = new Map<string, SubagentSnapshot>();
		for (const snapshot of input.snapshots.list()) {
			index.set(snapshot.convId, snapshot);
			if (snapshot.executionId) index.set(snapshot.executionId, snapshot);
		}
		return (snapshot) => {
			const seen = new Set<string>([snapshot.convId]);
			let parentId = parentIdOf(snapshot);
			while (parentId) {
				if (sameId(parentId, forSelfId)) return true;
				const parent = index.get(parentId);
				if (!parent) return false;
				if (sameId(parent.convId, forSelfId) || sameId(parent.executionId, forSelfId)) return true;
				if (seen.has(parent.convId)) return false;
				seen.add(parent.convId);
				parentId = parentIdOf(parent);
			}
			return false;
		};
	};

	return {
		spawnSubagent: (
			prompt,
			type,
			cwd,
			templateName,
			model,
			parentId,
			persist,
			thinking,
			notifyOnDone,
			isolation,
			extra,
			signal,
		) =>
			input.spawn({
				prompt,
				type,
				cwd,
				templateName,
				model,
				parentId: parentId ?? input.selfId?.(),
				persist,
				thinking,
				notifyOnDone,
				isolation,
				extra,
				signal,
			}),
		getSubagent: (convId) => input.snapshots.get(convId),
		listSubagents: (scope, forSelfId) => {
			const snapshots = input.snapshots.list(scope);
			return forSelfId ? snapshots.filter(belongsTo(forSelfId)) : snapshots;
		},
		steerSubagent: (convId, message) => input.steer(convIdOf(convId), message),
		stopSubagent: (convId) => input.stop(convIdOf(convId)),
		...(input.fail ? { failSubagent: (convId, error) => input.fail!(convIdOf(convId), error) } : {}),
		waitForSubagentSettle: async (ids, opts) => wakeReasonOf(await input.registry.waitForSettle(ids, opts)),
		listTemplates: () => input.templates(),
		isTemplateUsable: (name) => input.templates().some((template) => template.name === name),
		getActiveConversationId: () => input.selfId?.(),
		...(input.complete
			? { completeSubagent: (selfId, summary, evidence) => input.complete!(convIdOf(selfId), summary, evidence) }
			: {}),
		...(input.ledger
			? {
					listLedgerRuns: (opts) => input.ledger!.list(opts),
					getLedgerRun: (runId) => input.ledger!.read(runId),
					getLedgerEvents: (runId, limit) => input.ledger!.events(runId, limit),
				}
			: {}),
		...(input.consult
			? {
					consultParent: (selfId: string, questions: UiQuestion[], signal?: AbortSignal) =>
						input.consult!.consultParent(convIdOf(selfId), questions, signal),
					answerConsult: (
						selfId: string,
						runId: string,
						requestId: string,
						answers?: QuestionAnswer[],
						message?: string,
					) => input.consult!.answerConsult(convIdOf(selfId), runId, requestId, answers, message),
					escalateConsult: (selfId: string, runId: string, requestId: string) =>
						input.consult!.escalateConsult(convIdOf(selfId), runId, requestId),
					getPendingConsults: (parentId: string) => input.consult!.pending(parentId),
				}
			: {}),
		...(input.resume
			? { resumeLedgerRun: (selfId, runId, message) => input.resume!(convIdOf(selfId), runId, message) }
			: {}),
		...(input.dismiss ? { dismissSubagent: (convId, opts) => input.dismiss!(convIdOf(convId), opts) } : {}),
		handoffSubagent: async (fromRunId, toRunId, payload) => {

			if (!input.handoff) throw new Error("Handoff is unavailable: this host has no collaboration channel.");
			return input.handoff(fromRunId, toRunId, payload);
		},
	};
}

function wakeReasonOf(result: SettleWaitResult): SettleWakeReason {
	return result.reason === "settled" ? "changed" : result.reason;
}

import type { ConversationId } from "../../contracts/ids.js";
import type { QuestionResult } from "../../pending-question.js";
import type { ToolApprovalResolution } from "../../tool-approval.js";

export type InteractionKind = "approval" | "question" | "page" | "phone";

export type CallOutcome<T = unknown> = { ok: true; result?: T } | { ok: false; error: string };

export interface InteractionResults {
	approval: ToolApprovalResolution;
	question: QuestionResult;
	page: CallOutcome;
	phone: CallOutcome;
}

export type InteractionOutcomes = { [K in InteractionKind]: InteractionResults[K] };

export interface InteractionRecord {
	readonly kind: InteractionKind;
	readonly id: string;
	readonly conversationId: ConversationId;
	readonly createdAt: number;
	readonly payload?: unknown;
}

export interface InteractionRegistration {
	kind: InteractionKind;
	id: string;
	conversationId: ConversationId;
	createdAt: number;
	payload?: unknown;
}

export type InteractionSettleFn = <K extends InteractionKind>(
	kind: K,
	id: string,
	result: InteractionResults[K],
) => void;

export class InteractionInbox {
	private readonly entries = new Map<string, InteractionRecord>();

	constructor(private readonly onSettle: InteractionSettleFn) {}

	register(input: InteractionRegistration): boolean {
		if (this.entries.has(input.id)) return false;
		this.entries.set(input.id, { ...input });
		return true;
	}

	has(id: string): boolean {
		return this.entries.has(id);
	}

	get(id: string): InteractionRecord | undefined {
		return this.entries.get(id);
	}

	list(kind: InteractionKind): InteractionRecord[] {
		const out: InteractionRecord[] = [];
		for (const entry of this.entries.values()) {
			if (entry.kind === kind) out.push(entry);
		}
		return out;
	}

	size(kind: InteractionKind): number {
		let count = 0;
		for (const entry of this.entries.values()) {
			if (entry.kind === kind) count++;
		}
		return count;
	}

	total(): number {
		return this.entries.size;
	}

	settle<K extends InteractionKind>(kind: K, id: string, result: InteractionResults[K]): boolean {
		const entry = this.entries.get(id);
		if (!entry || entry.kind !== kind) return false;
		this.entries.delete(id);
		this.onSettle(kind, id, result);
		return true;
	}

	drain(kind: InteractionKind): InteractionRecord[] {
		const taken: InteractionRecord[] = [];
		// eslint-disable-next-line unicorn/no-useless-spread -- 快照：循环里会从 map 删项（迭代中改集合）
		for (const entry of [...this.entries.values()]) {
			if (entry.kind !== kind) continue;
			this.entries.delete(entry.id);
			taken.push(entry);
		}
		return taken;
	}

	cancelConversation(conversationId: ConversationId, outcomes: InteractionOutcomes): number {
		return this.cancelWhere((entry) => entry.conversationId === conversationId, outcomes);
	}

	cancelAll(outcomes: InteractionOutcomes): number {
		return this.cancelWhere(() => true, outcomes);
	}

	private cancelWhere(match: (entry: InteractionRecord) => boolean, outcomes: InteractionOutcomes): number {
		let settled = 0;

		// eslint-disable-next-line unicorn/no-useless-spread -- 同上，循环里会从 map 删项
		for (const entry of [...this.entries.values()]) {
			if (!match(entry)) continue;
			let done = false;
			switch (entry.kind) {
				case "approval":
					done = this.settle("approval", entry.id, outcomes.approval);
					break;
				case "question":
					done = this.settle("question", entry.id, outcomes.question);
					break;
				case "page":
					done = this.settle("page", entry.id, outcomes.page);
					break;
				case "phone":
					done = this.settle("phone", entry.id, outcomes.phone);
					break;
			}
			if (done) settled++;
		}
		return settled;
	}
}

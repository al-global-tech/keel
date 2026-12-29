import type { QuestionResult } from "../../pending-question.js";
import type { QuestionAnswer, ServerMessage, UiQuestion } from "../../../../../shared/protocol.js";
import type { TransportPort } from "../../contracts/ports.js";
import type { InteractionInbox } from "./inbox.js";

export interface AskUserWaiter {

	askUser(questions: UiQuestion[], signal: AbortSignal, conversationId?: string): Promise<QuestionResult>;

	answer(id: string, answers: QuestionAnswer[], cancelled?: boolean, cancelReason?: string): boolean;

	pendingForSnapshot(conversationId: string): Array<{ id: string; questions: UiQuestion[] }>;

	cancelConversation(conversationId: string, reason: string): number;

	list(): Array<{ id: string; conversationId: string; questions: UiQuestion[]; createdAt: number }>;

	transferOut(conversationIds: ReadonlySet<string>): PendingAskTransfer[];

	transferIn(transfers: readonly PendingAskTransfer[]): void;
}

export interface PendingAskTransfer {
	readonly id: string;
	readonly conversationId: string;
	readonly questions: UiQuestion[];
	readonly createdAt: number;
	readonly settle: (result: QuestionResult) => void;
	readonly detachAbort: () => void;
}

type QuestionFrame = Extract<ServerMessage, { type: "question_pending" }>;

interface PendingAsk {
	readonly conversationId: string;
	readonly questions: UiQuestion[];
	readonly createdAt: number;
	readonly settle: (result: QuestionResult) => void;

	readonly detachAbort: () => void;
}

const TRANSPORT_CLOSED_REASON = "通道已关闭，提问无法送达";
const SEND_FAILED_REASON = "提问帧发送失败";
const ABORTED_REASON = "提问已中止";

function cancelled(reason?: string, userNote = false): QuestionResult {
	if (reason === undefined || reason === "") return { cancelled: true };
	return userNote ? { cancelled: true, reason, userNote: true } : { cancelled: true, reason };
}

function deferred<T>(): { promise: Promise<T>; settle: (value: T) => void } {
	let settle!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		settle = done;
	});
	return { promise, settle };
}

function questionFrame(id: string, questions: UiQuestion[], conversationId: string): QuestionFrame {
	return {
		type: "question_pending",
		id,
		questions,
		...(conversationId === "" ? {} : { conversationId }),
	};
}

export function createAskUserWaiter(input: {
	inbox: InteractionInbox;
	transport: TransportPort;

	nextId?: () => string;
	onChanged?: () => void;
}): AskUserWaiter {
	const { inbox, transport } = input;
	const pending = new Map<string, PendingAsk>();
	const usedIds = new Set<string>();
	let idSeq = 0;
	let seq = 0;
	const defaultNextId = () => {
		let id: string;
		do {
			id = `q-${++idSeq}`;
		} while (usedIds.has(id));
		usedIds.add(id);
		return id;
	};
	const nextId = input.nextId ?? defaultNextId;

	const settleEntry = (id: string, result: QuestionResult): boolean => {
		const entry = pending.get(id);
		if (!entry) return false;
		pending.delete(id);
		entry.detachAbort();
		entry.settle(result);
		if (!transport.isClosed()) {
			try {
				transport.send({ type: "question_retracted", id });
			} catch {

			}
		}
		inbox.settle("question", id, result);
		input.onChanged?.();
		return true;
	};

	return {
		async askUser(questions: UiQuestion[], signal: AbortSignal, conversationId?: string): Promise<QuestionResult> {
			if (transport.isClosed()) return cancelled(TRANSPORT_CLOSED_REASON);
			if (signal.aborted) return cancelled(ABORTED_REASON);
			const id = nextId();
			usedIds.add(id);
			const seqMatch = /^q-(\d+)$/.exec(id);
			if (seqMatch) {
				const num = parseInt(seqMatch[1], 10);
				if (Number.isFinite(num) && num > idSeq) idSeq = num;
			}

			const owner = conversationId ?? "";

			const asked = [...questions];
			const { promise, settle } = deferred<QuestionResult>();
			const nowSeq = ++seq;

			if (!inbox.register({ kind: "question", id, conversationId: owner, createdAt: nowSeq })) {
				return cancelled(`提问 id 重复：${id}`);
			}
			const onAbort = () => settleEntry(id, cancelled(ABORTED_REASON));
			signal.addEventListener("abort", onAbort, { once: true });
			pending.set(id, {
				conversationId: owner,
				questions: asked,
				createdAt: nowSeq,
				settle,
				detachAbort: () => signal.removeEventListener("abort", onAbort),
			});
			try {
				transport.send(questionFrame(id, asked, owner));
			} catch {
				settleEntry(id, cancelled(SEND_FAILED_REASON));
			}
			input.onChanged?.();
			return promise;
		},

		answer(id: string, answers: QuestionAnswer[], cancelledFlag?: boolean, cancelReason?: string): boolean {
			const note = (cancelReason ?? "").trim();
			return settleEntry(id, cancelledFlag ? cancelled(cancelReason, note.length > 0) : answers);
		},

		pendingForSnapshot(conversationId: string): Array<{ id: string; questions: UiQuestion[] }> {
			const out: Array<{ id: string; questions: UiQuestion[] }> = [];
			for (const [id, entry] of pending) {
				if (entry.conversationId === conversationId) out.push({ id, questions: entry.questions });
			}
			return out;
		},

		list(): Array<{ id: string; conversationId: string; questions: UiQuestion[]; createdAt: number }> {
			const out: Array<{ id: string; conversationId: string; questions: UiQuestion[]; createdAt: number }> = [];
			for (const [id, entry] of pending) {
				out.push({ id, conversationId: entry.conversationId, questions: entry.questions, createdAt: entry.createdAt });
			}
			return out;
		},

		cancelConversation(conversationId: string, reason: string): number {

			const targets: string[] = [];
			for (const [id, entry] of pending) {
				if (entry.conversationId === conversationId) targets.push(id);
			}
			let settled = 0;
			for (const id of targets) {
				if (settleEntry(id, cancelled(reason))) settled++;
			}
			return settled;
		},

		transferOut(conversationIds: ReadonlySet<string>): PendingAskTransfer[] {
			const out: PendingAskTransfer[] = [];
			for (const [id, entry] of pending) {
				if (conversationIds.has(entry.conversationId)) {
					pending.delete(id);
					out.push({
						id,
						conversationId: entry.conversationId,
						questions: entry.questions,
						createdAt: entry.createdAt,
						settle: entry.settle,
						detachAbort: entry.detachAbort,
					});
					if (!transport.isClosed()) {
						try {
							transport.send({ type: "question_retracted", id });
						} catch {}
					}
				}
			}
			if (out.length > 0) input.onChanged?.();
			return out;
		},

		transferIn(transfers: readonly PendingAskTransfer[]): void {
			if (transfers.length === 0) return;
			for (const t of transfers) {
				usedIds.add(t.id);
				const seqMatch = /^q-(\d+)$/.exec(t.id);
				if (seqMatch) {
					const num = parseInt(seqMatch[1], 10);
					if (Number.isFinite(num) && num > idSeq) idSeq = num;
				}
				pending.set(t.id, {
					conversationId: t.conversationId,
					questions: t.questions,
					createdAt: t.createdAt,
					settle: t.settle,
					detachAbort: t.detachAbort,
				});
				inbox.register({ kind: "question", id: t.id, conversationId: t.conversationId, createdAt: t.createdAt });
				if (!transport.isClosed()) {
					try {
						transport.send(questionFrame(t.id, t.questions, t.conversationId));
					} catch {}
				}
			}
			input.onChanged?.();
		},
	};
}

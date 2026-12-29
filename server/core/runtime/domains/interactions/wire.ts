import type { ToolApprovalResolution } from "../../tool-approval.js";
import type {
	ServerMessage,
	UiApprovalCategory,
	UiApprovalHit,
	UiToolApproval,
} from "../../../../../shared/protocol.js";
import type { TransportPort } from "../../contracts/ports.js";
import { pick } from "../../i18n.js";
import type { InteractionInbox } from "./inbox.js";

export interface ApprovalRequestInput {
	conversationId: string;
	toolName: string;
	params?: unknown;
	reason?: string;
	reasonEn?: string;

	category?: UiApprovalCategory | string;
	hits?: UiApprovalHit[];
	signal?: AbortSignal;
}

export interface ApprovalWaiter {

	request(input: ApprovalRequestInput): Promise<ToolApprovalResolution>;

	resolve(id: string, decision: "approve" | "deny" | "edit", editedParams?: unknown, reason?: string): boolean;

	pendingForSnapshot(conversationId: string): UiToolApproval[];

	list(): UiToolApproval[];

	cancelConversation(conversationId: string, reason: string): number;

	settleAll(decision: "approve" | "deny", reason: string): number;
}

type ApprovalFrame = Extract<ServerMessage, { type: "tool_approval_pending" }>;

interface PendingApproval {
	readonly conversationId: string;
	readonly approval: UiToolApproval;
	readonly settle: (result: ToolApprovalResolution) => void;

	readonly detachAbort: () => void;
}

const TRANSPORT_CLOSED_ZH = "通道已关闭，审批无法送达";
const TRANSPORT_CLOSED_EN = "Channel closed: approval could not be delivered";
const SEND_FAILED_ZH = "审批帧发送失败";
const SEND_FAILED_EN = "Failed to send the approval frame";
const ABORTED_ZH = "审批已中止";
const ABORTED_EN = "Approval aborted";

function approvalCategory(category: UiApprovalCategory | string | undefined): UiApprovalCategory | undefined {
	if (!category) return undefined;
	if (typeof category === "string") return { id: category, label: category, labelEn: category };
	return category;
}

function deferred<T>(): { promise: Promise<T>; settle: (value: T) => void } {
	let settle!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		settle = done;
	});
	return { promise, settle };
}

function approvalFrame(approval: UiToolApproval): ApprovalFrame {
	return {
		type: "tool_approval_pending",
		id: approval.id,
		toolCallId: approval.toolCallId,
		toolName: approval.toolName,
		params: approval.params,
		...(approval.reason === undefined ? {} : { reason: approval.reason }),
		...(approval.reasonEn === undefined ? {} : { reasonEn: approval.reasonEn }),
		...(approval.hits === undefined ? {} : { hits: approval.hits }),
		...(approval.category === undefined ? {} : { category: approval.category }),
		...(approval.argsEditable === true ? { argsEditable: true } : {}),
		conversationId: approval.conversationId,
	};
}

export function createApprovalWaiter(input: {
	inbox: InteractionInbox;
	transport: TransportPort;

	nextId?: () => string;

	lang?: () => string;

	onChanged?: () => void;
}): ApprovalWaiter {
	const { inbox, transport } = input;
	const lang = input.lang ?? (() => "zh");
	const pending = new Map<string, PendingApproval>();
	let idSeq = 0;
	let seq = 0;
	const nextId = input.nextId ?? (() => `appr-${++idSeq}`);

	const settleEntry = (id: string, result: ToolApprovalResolution): boolean => {
		const entry = pending.get(id);
		if (!entry) return false;
		pending.delete(id);
		entry.detachAbort();
		entry.settle(result);
		if (!transport.isClosed()) {
			try {
				transport.send({ type: "tool_approval_resolved", id });
			} catch {

			}
		}
		inbox.settle("approval", id, result);
		try {
			input.onChanged?.();
		} catch {}
		return true;
	};

	return {
		async request(req: ApprovalRequestInput): Promise<ToolApprovalResolution> {
			if (transport.isClosed())
				return { decision: "deny", reason: pick(lang(), TRANSPORT_CLOSED_ZH, TRANSPORT_CLOSED_EN) };
			if (req.signal?.aborted) return { decision: "deny", reason: pick(lang(), ABORTED_ZH, ABORTED_EN) };
			const id = nextId();
			const category = approvalCategory(req.category);
			const approval: UiToolApproval = {
				id,

				toolCallId: id,
				toolName: req.toolName,
				params: req.params ?? {},
				...(req.reason === undefined ? {} : { reason: req.reason }),
				...(req.reasonEn === undefined ? {} : { reasonEn: req.reasonEn }),
				...(req.hits === undefined ? {} : { hits: req.hits }),
				...(category === undefined ? {} : { category }),

				argsEditable: true,
				conversationId: req.conversationId,
			};
			const { promise, settle } = deferred<ToolApprovalResolution>();

			if (!inbox.register({ kind: "approval", id, conversationId: req.conversationId, createdAt: ++seq })) {
				return {
					decision: "deny",
					reason: pick(lang(), `审批 id 重复：${id}`, `Duplicate approval id: ${id}`),
				};
			}
			const signal = req.signal;
			const onAbort = () => settleEntry(id, { decision: "deny", reason: pick(lang(), ABORTED_ZH, ABORTED_EN) });
			signal?.addEventListener("abort", onAbort, { once: true });
			pending.set(id, {
				conversationId: req.conversationId,
				approval,
				settle,
				detachAbort: () => signal?.removeEventListener("abort", onAbort),
			});
			try {
				transport.send(approvalFrame(approval));
			} catch {
				settleEntry(id, { decision: "deny", reason: pick(lang(), SEND_FAILED_ZH, SEND_FAILED_EN) });
			}
			try {
				input.onChanged?.();
			} catch {}
			return promise;
		},

		resolve(id: string, decision: "approve" | "deny" | "edit", editedParams?: unknown, reason?: string): boolean {
			return settleEntry(id, {
				decision,
				...(editedParams === undefined ? {} : { editedParams }),
				...(reason === undefined ? {} : { reason }),
			});
		},

		pendingForSnapshot(conversationId: string): UiToolApproval[] {
			const out: UiToolApproval[] = [];
			for (const entry of pending.values()) {
				if (entry.conversationId === conversationId) out.push(entry.approval);
			}
			return out;
		},

		list(): UiToolApproval[] {
			return [...pending.values()].map((entry) => entry.approval);
		},

		cancelConversation(conversationId: string, reason: string): number {
			let settled = 0;

			for (const record of inbox.list("approval")) {
				if (record.conversationId !== conversationId) continue;
				if (settleEntry(record.id, { decision: "deny", reason })) settled++;
			}
			return settled;
		},

		settleAll(decision: "approve" | "deny", reason: string): number {
			let settled = 0;

			for (const id of [...pending.keys()]) {
				if (settleEntry(id, { decision, reason })) settled++;
			}
			return settled;
		},
	};
}

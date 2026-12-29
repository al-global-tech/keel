import { randomUUID } from "node:crypto";
import type { ApprovalDecision } from "../../keel-engine/src/index.js";
import type { AgentEventSink } from "../universal/driver-base.js";

export interface ApprovalBridgeOptions {

	readonly sink: () => AgentEventSink | null;

	readonly enabled: () => boolean;

	readonly newRequestId?: () => string;
}

export type ApprovalReply = "approve" | "edit" | "deny";

export class ApprovalBridge {
	private readonly pending = new Map<string, (decision: ApprovalDecision) => void>();
	private readonly options: ApprovalBridgeOptions;

	constructor(options: ApprovalBridgeOptions) {
		this.options = options;
	}

	get pendingCount(): number {
		return this.pending.size;
	}

	decide = (call: {
		readonly tool: { readonly name: string };
		readonly args: Record<string, unknown>;
	}): ApprovalDecision | Promise<ApprovalDecision> => {
		if (!this.options.enabled()) return "allow";
		const sink = this.options.sink();
		if (!sink?.supportsApproval || !sink.onApprovalRequest) return "allow";

		const requestId = (this.options.newRequestId ?? randomUUID)();
		const signal = (call as { readonly signal?: AbortSignal }).signal;
		return new Promise<ApprovalDecision>((resolve) => {
			const settle = (decision: ApprovalDecision) => {
				signal?.removeEventListener("abort", onAbort);
				resolve(decision);
			};
			const onAbort = () => {
				this.pending.delete(requestId);
				resolve({ allow: false, reason: "Aborted" });
			};
			signal?.addEventListener("abort", onAbort, { once: true });
			this.pending.set(requestId, settle);

			sink.onApprovalRequest!(requestId, call.tool.name, { ...call.args });
		});
	};

	respond(requestId: string, reply: ApprovalReply, editedParams?: Record<string, unknown>, reason?: string): boolean {
		const resolver = this.pending.get(requestId);
		if (!resolver) return false;
		this.pending.delete(requestId);
		if (reply === "approve") resolver("allow");
		else if (reply === "edit") resolver({ allow: true, ...(editedParams ? { editedArgs: editedParams } : {}) });
		else resolver({ allow: false, reason });
		return true;
	}

	cancelAll(reason: string): void {
		for (const [, resolve] of this.pending) resolve({ allow: false, reason });
		this.pending.clear();
	}
}

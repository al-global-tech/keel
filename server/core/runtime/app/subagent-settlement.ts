import type { ClientRuntime } from "./client-runtime.js";
import type { SubagentRegistry, SubagentSettleState } from "../domains/subagents/registry.js";
import { shouldAutoNotify, type SubagentNoticeItem } from "../../../../shared/subagent-notices.js";
import {
	toLedgerEvidence,
	type LedgerRunRecord,
	type SubagentLedger,
	type TerminalLedgerState,
} from "../subagent-ledger.js";
import type { SubagentEvidence } from "../subagent-evidence.js";

export interface SubagentSettlementOutcome {
	state: SubagentSettleState;
	error?: string;
	output?: string;
	evidence?: SubagentEvidence;

	parentId?: string;
	type?: string;
	title?: string;
	cwd?: string;
}

export interface SubagentSettlementDeps {
	registry: SubagentRegistry;

	ledgerFor(owner: ClientRuntime): SubagentLedger | undefined;

	announce(owner: ClientRuntime, parentId: string, item: SubagentNoticeItem): void;
	now(): number;
}

export interface SubagentSettlement {

	settle(owner: ClientRuntime, runId: string, outcome: SubagentSettlementOutcome, opts?: { notify?: boolean }): void;
}

export function createSubagentSettlement(deps: SubagentSettlementDeps): SubagentSettlement {
	return {
		settle(owner, runId, outcome, opts = {}): void {
			const record = deps.registry.get(runId);

			const settledConv = owner.registry.get(runId);
			deps.registry.settle(
				runId,
				outcome.error === undefined ? { state: outcome.state } : { state: outcome.state, error: outcome.error },
			);

			const settled = deps.registry.get(runId);
			const terminal = settled?.state ?? outcome.state;
			const finishedAt = deps.now();
			const ledgerState: TerminalLedgerState =
				terminal === "done" ? "done" : terminal === "failed" ? "failed" : "canceled";
			const ledger = deps.ledgerFor(owner);
			if (ledger) {
				const patch: Partial<LedgerRunRecord> = {
					...(outcome.output ? { outputTail: outcome.output } : {}),
					...(outcome.error ? { error: outcome.error } : {}),
					...(outcome.evidence ? { evidence: toLedgerEvidence(outcome.evidence) } : {}),

					...(settledConv?.meta.sessionFile ? { sessionFile: settledConv.meta.sessionFile } : {}),
					persisted: settledConv ? !settledConv.ephemeral : false,
				};

				if (!ledger.finish(runId, ledgerState, patch) && !ledger.read(runId)) {
					ledger.upsert({
						...patch,
						runId,
						parentRunId: record?.parentId ?? outcome.parentId ?? "",
						cwd: outcome.cwd ?? owner.cwd,
						type: record?.type ?? outcome.type ?? "subagent",
						title: record?.title ?? outcome.title ?? runId,

						prompt: record?.prompt ?? outcome.title ?? runId,
						persisted: settledConv ? !settledConv.ephemeral : false,
						createdAt: finishedAt,
						state: ledgerState,
						finishedAt,
						updatedAt: finishedAt,
						bootId: "",
					});
				}
			}

			if (opts.notify === false || outcome.state !== terminal || terminal === "stopped") return;
			if (!shouldAutoNotify(settled?.notifyOnDone)) return;
			const parentId = settled?.parentId ?? outcome.parentId;
			if (!parentId) return;
			deps.announce(owner, parentId, {
				id: runId,
				type: settled?.type ?? outcome.type ?? "subagent",
				title: settled?.title ?? outcome.title ?? runId,
				state: settled?.state === "failed" ? "failed" : "done",
				output: outcome.output ?? "",
				...(outcome.error ? { error: outcome.error } : {}),
			});
		},
	};
}

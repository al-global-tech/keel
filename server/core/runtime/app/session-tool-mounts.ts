import type { HostToolPorts } from "../contracts/host-tools.js";
import type { PlanState, PlanStep } from "../../../../shared/protocol.js";
import type { Conversation } from "../kernel/conversation/index.js";
import { makePlanUpdateTool } from "../adapters/tools/plan-update.js";
import { makeCommunicateToolFor, type CommunicationHostBundle } from "./communication-host.js";
import { compactContextToolsOf } from "./manual-compaction.js";

export interface SessionToolMountInput {
	conv: Conversation;

	isBotFace: boolean;
	lang(): string;
	hostTools?: HostToolPorts;
	communication?: CommunicationHostBundle;

	messages(): readonly unknown[];

	pendingCheckpoint?: import("./manual-compaction.js").PendingCheckpointStorePort;
	updatePlan(steps: PlanStep[], activeStepId?: string | null): PlanState | null;

	describePlan(plan: PlanState | null): string;
}

export function sessionHostToolsOf(input: SessionToolMountInput): unknown[] {
	const tools: unknown[] = [];
	const { conv } = input;

	if (input.communication && !input.isBotFace) tools.push(makeCommunicateToolFor(input.communication, conv));

	tools.push(
		...compactContextToolsOf({
			hostTools: input.hostTools,
			conv,
			isBotFace: input.isBotFace,
			lang: input.lang,
			messages: input.messages,
			...(input.pendingCheckpoint ? { pendingCheckpoint: input.pendingCheckpoint } : {}),
		}),
	);

	if (conv.meta.kind === "user" && !input.isBotFace) {
		tools.push(
			makePlanUpdateTool({
				updatePlan: (steps, activeStepId) => input.updatePlan(steps, activeStepId),
				describePlan: input.describePlan,
			}),
		);
	}

	return tools;
}

import type { ModelTransport, PluginHost } from "../../keel-engine/src/index.js";
import { startKeelHost, type KeelHostSlots } from "./keel-host.js";
import type { KeelPlan } from "./keel-plan.js";
import { buildKeelPlan, type KeelPlanContext } from "./keel-plan.js";

export interface KeelEngineRuntime {

	readonly planMode: boolean;
	readonly delegateMode: boolean;

	readonly slots: KeelHostSlots;

	readonly transport?: ModelTransport;
}

export interface KeelEngine {
	readonly plan: KeelPlan;
	readonly host: PluginHost;
}

export async function startKeelEngine(plan: KeelPlan, runtime: KeelEngineRuntime): Promise<KeelEngine> {
	const host = await startKeelHost({
		base: plan.base,
		patches: plan.patches,
		...(runtime.transport ? { transport: runtime.transport } : {}),
		planGate: plan.planGate,
		delegateGate: plan.delegateGate,
		enabled: { planMode: runtime.planMode, delegateMode: runtime.delegateMode },
		slots: runtime.slots,
	});
	return { plan, host };
}

export async function createKeelEngine(ctx: KeelPlanContext, runtime: KeelEngineRuntime): Promise<KeelEngine> {
	return startKeelEngine(buildKeelPlan(ctx), runtime);
}

export type SessionPhase = "idle" | "running" | "compacting" | "retiring" | "retired";

export type DeliveryKind = "prompt" | "steer" | "follow_up";

export type DeliveryVerdict = "run" | "steer" | "queue" | "reject";

export function deliveryMode(phase: SessionPhase, kind: DeliveryKind): DeliveryVerdict {
	if (phase === "retiring" || phase === "retired") return "reject";
	if (phase === "running") return kind === "steer" ? "steer" : "queue";
	if (phase === "compacting") return "queue";

	return "run";
}

export const DELIVERY_PHASES: readonly SessionPhase[] = ["idle", "running", "compacting", "retiring", "retired"];
export const DELIVERY_KINDS: readonly DeliveryKind[] = ["prompt", "steer", "follow_up"];

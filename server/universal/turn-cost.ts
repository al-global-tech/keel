import type { AgentTurnUsage } from "./driver-base.js";

export type CostBasis = "per-turn" | "cumulative";

export interface CostReading {
	usd?: number;
	basis?: CostBasis;
}

export interface TurnCostInput {
	usage?: AgentTurnUsage;

	reading: CostReading;

	spentUSD: number;

	lastCumulativeUSD?: number;
}

export interface TurnCostResult {

	costUSD: number;

	lastCumulativeUSD?: number;
}

export function turnCostOf(input: TurnCostInput): TurnCostResult {
	const usd = input.reading.usd;
	if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) return { costUSD: 0 };
	if (input.reading.basis !== "cumulative") return { costUSD: usd };
	const baseline = input.lastCumulativeUSD ?? input.spentUSD;
	const delta = usd - baseline;
	return { costUSD: delta >= 0 ? delta : usd, lastCumulativeUSD: usd };
}

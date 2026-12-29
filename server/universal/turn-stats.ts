import { contextUsagePercent, type ContextWindowSource } from "../core/runtime/context-usage-percent.js";
import type { AgentTurnMeta, BaseAgentDriver } from "./driver-base.js";
import type { ModelRegistry } from "./model-registry.js";
import { turnCostOf } from "./turn-cost.js";
import type { UniversalConversation, UniversalConversationStats } from "./universal-types.js";

export interface TurnStatsHost {
	currentModel: () => string;
	agentDir: () => string;
}

export class TurnStats {

	private readonly costBaselines = new Map<string, number>();

	constructor(
		private readonly models: ModelRegistry,
		private readonly host: TurnStatsHost,
	) {}

	settleTurnCost(conv: UniversalConversation, driver: BaseAgentDriver, meta: AgentTurnMeta | undefined): number {
		const input = {
			usage: meta?.usage,
			reading: { usd: meta?.costUSD ?? meta?.usage?.costUSD, basis: meta?.usage?.costBasis },
			spentUSD: conv.stats?.cost ?? 0,
			lastCumulativeUSD: this.costBaselines.get(conv.id),
		};

		const compute = typeof driver.computeTurnCost === "function" ? driver.computeTurnCost.bind(driver) : turnCostOf;
		const result = compute(input);
		if (typeof result.lastCumulativeUSD === "number") this.costBaselines.set(conv.id, result.lastCumulativeUSD);
		return result.costUSD;
	}

	emptyStats(contextWindow = this.resolveCurrentModelContextWindow()): UniversalConversationStats {
		return {
			tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			cost: 0,
			contextUsage: { tokens: null, contextWindow, percent: null },
		};
	}

	ensureStats(conv: UniversalConversation): UniversalConversationStats {
		conv.stats ??= this.emptyStats();
		return conv.stats;
	}

	applyContextUsage(
		conv: UniversalConversation,
		tokens: number | null,
		contextWindow?: number,
		source?: ContextWindowSource,
	): void {
		this.noteRuntimeContextWindow(contextWindow);
		const stats = this.ensureStats(conv);
		const win = contextWindow ?? stats.contextUsage.contextWindow ?? this.resolveCurrentModelContextWindow();
		stats.contextUsage = {
			tokens,
			contextWindow: win,
			percent: contextUsagePercent(tokens, win),
			contextWindowSource:
				source ?? stats.contextUsage.contextWindowSource ?? this.resolveCurrentModelContextMeta().source,
		};
	}

	resolveCurrentModelContextWindow(): number {
		return this.models.resolveContextWindow(this.host.currentModel(), this.host.agentDir());
	}

	private resolveCurrentModelContextMeta(): { contextWindow: number; source: ContextWindowSource } {
		return this.models.resolveContextMeta(this.host.currentModel(), this.host.agentDir());
	}

	private noteRuntimeContextWindow(contextWindow: number | undefined): void {
		this.models.noteRuntimeContextWindow(this.host.currentModel(), contextWindow);
	}
}

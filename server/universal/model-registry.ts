import { readModelsJson } from "../model-resolver.js";
import type { ContextWindowSource } from "../core/runtime/context-usage-percent.js";

export interface UniversalModelEntry {
	id: string;
	name: string;
	provider: string;
	vision: boolean;
	contextWindow?: number;
	contextWindowSource?: ContextWindowSource;
}

export class ModelRegistry {
	private readonly models = new Map<string, UniversalModelEntry>();

	private readonly runtimeContextWindows = new Map<string, number>();

	get modelsMap(): Map<string, UniversalModelEntry> {
		return this.models;
	}

	seedBuiltin(driverId: string, models: ReadonlyArray<{ id: string; name: string }>): void {
		for (const d of models) {
			const canonicalId = `${driverId}/${d.id}`;
			const entry = { id: d.id, name: d.name, provider: driverId, vision: true };
			this.models.set(canonicalId, entry);
			this.models.set(d.id, entry);
		}
	}

	resolveInfo(currentModel: string, driverId: string): { id: string; name: string; provider: string; vision: boolean } {
		const found = this.models.get(currentModel);
		if (found) return found;

		if (currentModel.includes("/")) {
			const slash = currentModel.indexOf("/");
			const provider = currentModel.slice(0, slash);
			const bareId = currentModel.slice(slash + 1);
			return {
				id: bareId,
				name: bareId,
				provider,
				vision: true,
			};
		}

		return {
			id: currentModel,
			name: currentModel,
			provider: driverId,
			vision: true,
		};
	}

	resolveContextMeta(
		currentModel: string,
		agentDir: string,
	): {
		contextWindow: number;
		source: ContextWindowSource;
	} {
		const { providers } = readModelsJson(agentDir);
		for (const p of Object.values(providers)) {
			if (Array.isArray(p.models)) {
				for (const m of p.models) {
					const row = m as Record<string, unknown>;
					if (typeof row.id === "string" && (row.id === currentModel || currentModel.endsWith(`/${row.id}`))) {
						if (typeof row.contextWindow === "number" && row.contextWindow > 0) {
							return { contextWindow: row.contextWindow, source: "override" };
						}
					}
				}
			}
		}
		const mapped = this.models.get(currentModel);
		if (mapped && typeof mapped.contextWindow === "number" && mapped.contextWindow > 0) {
			return {
				contextWindow: mapped.contextWindow,
				source: mapped.contextWindowSource ?? "discovered",
			};
		}
		const runtime = this.runtimeContextWindows.get(currentModel);
		if (typeof runtime === "number" && runtime > 0) {
			return { contextWindow: runtime, source: "discovered" };
		}
		return { contextWindow: 0, source: "unknown" };
	}

	noteRuntimeContextWindow(currentModel: string, contextWindow: number | undefined): void {
		if (typeof contextWindow !== "number" || !Number.isFinite(contextWindow) || contextWindow <= 0) return;
		if (this.runtimeContextWindows.get(currentModel) === contextWindow) return;
		this.runtimeContextWindows.set(currentModel, contextWindow);
	}

	resolveContextWindow(currentModel: string, agentDir: string): number {
		return this.resolveContextMeta(currentModel, agentDir).contextWindow;
	}
}

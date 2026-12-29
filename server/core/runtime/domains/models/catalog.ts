import { join } from "node:path";
import type { ModelInfo } from "../../../../../shared/protocol.js";
import type {
	CatalogModel,
	ModelCatalogRuntime,
	ModelRuntimeFactory,
	ModelRuntimePaths,
} from "../../contracts/models.js";

export type { CatalogModel, ModelCatalogRuntime, ModelRuntimeFactory, ModelRuntimePaths };

export interface LoadModelCatalogOptions {
	agentDir: string;

	allowNetwork: boolean;

	runtimeFactory: ModelRuntimeFactory;
}

const REFRESH_TIMEOUT_MS = 15_000;

export function modelRuntimePaths(agentDir: string): ModelRuntimePaths {
	return { authPath: join(agentDir, "auth.json"), modelsPath: join(agentDir, "models.json") };
}

export function toWireModel(model: CatalogModel): ModelInfo {
	return {
		id: `${model.provider}/${model.id}`,
		name: model.name.replace(/\s*\(new\)$/i, "").trim(),
		provider: model.provider,
		reasoning: model.reasoning,
		vision: model.input?.includes("image") ?? false,
	};
}

export async function readModelCatalog(runtime: ModelCatalogRuntime, allowNetwork: boolean): Promise<ModelInfo[]> {
	await runtime.refresh({ allowNetwork, signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS) }).catch(() => {});
	const available = await runtime.getAvailable();
	return available.map(toWireModel);
}

export async function loadModelCatalog(options: LoadModelCatalogOptions): Promise<ModelInfo[]> {
	const runtime = await options.runtimeFactory(modelRuntimePaths(options.agentDir));
	return readModelCatalog(runtime, options.allowNetwork);
}

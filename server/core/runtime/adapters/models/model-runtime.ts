import { ModelRuntime, resolveModelScopeWithDiagnostics } from "@earendil-works/pi-coding-agent";
import type { ModelCatalogRuntime, ModelRuntimePaths } from "../../contracts/models.js";

export type { ModelRuntimePaths };

export async function createModelRuntime(paths: ModelRuntimePaths): Promise<ModelCatalogRuntime> {
	const runtime = await ModelRuntime.create({ authPath: paths.authPath, modelsPath: paths.modelsPath });
	return {
		refresh: (options) => runtime.refresh(options),
		getAvailable: () => runtime.getAvailable(),
		getModel: (provider, id) => runtime.getModel(provider, id),
		enabledScope: async (patterns) => {
			if (patterns.length === 0) return undefined;
			const { scopedModels } = await resolveModelScopeWithDiagnostics([...patterns], runtime);
			return scopedModels.map((scoped) => `${scoped.model.provider}/${scoped.model.id}`);
		},
	};
}

export function createModelRuntimeFactory(): (paths: ModelRuntimePaths) => Promise<ModelCatalogRuntime> {
	return (paths) => createModelRuntime(paths);
}

export interface CatalogModel {
	id: string;
	name: string;
	provider: string;
	reasoning: boolean;
	input?: readonly string[];
}

export interface ModelCatalogRuntime {
	refresh(options: { allowNetwork: boolean; signal: AbortSignal }): Promise<unknown>;
	getAvailable(): Promise<readonly CatalogModel[]>;

	getModel?(provider: string, id: string): unknown | undefined;

	enabledScope?(patterns: readonly string[]): Promise<readonly string[] | undefined>;
}

export interface ModelRuntimePaths {
	authPath: string;
	modelsPath: string;
}

export type ModelRuntimeFactory = (paths: ModelRuntimePaths) => Promise<ModelCatalogRuntime>;

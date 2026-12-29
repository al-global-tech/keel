import type { ModelInfo, ServerMessage } from "../../../../../shared/protocol.js";
import type { TransportPort } from "../../contracts/ports.js";
import { modelRuntimePaths, readModelCatalog, type ModelCatalogRuntime, type ModelRuntimeFactory } from "./catalog.js";

export interface ModelPusherOptions {
	transport: TransportPort;
	agentDir: string;
	runtimeFactory: ModelRuntimeFactory;

	sessionRuntime?: () => ModelCatalogRuntime | undefined;

	allowNetwork?: boolean;

	enabledPatterns?: () => readonly string[] | undefined;
}

export interface ModelPusher {

	push(): Promise<ModelInfo[]>;

	invalidate(): void;

	getModel(provider: string, id: string): Promise<unknown | undefined>;
}

async function withEnabledScope(
	runtime: ModelCatalogRuntime,
	models: readonly ModelInfo[],
	enabledPatterns?: () => readonly string[] | undefined,
): Promise<ModelInfo[]> {
	const patterns = enabledPatterns?.() ?? [];
	if (patterns.length === 0 || !runtime.enabledScope) return [...models];
	let enabled: ReadonlySet<string> | undefined;
	try {
		enabled = new Set((await runtime.enabledScope(patterns)) ?? []);
	} catch {
		return [...models];
	}
	return models.map((model) => ({ ...model, enabled: enabled?.has(model.id) ?? false }));
}

export function buildModelsFrame(models: readonly ModelInfo[]): ServerMessage {
	return { type: "models", models: [...models] };
}

export function createModelPusher(options: ModelPusherOptions): ModelPusher {
	const allowNetwork = options.allowNetwork ?? true;
	let runtime: Promise<ModelCatalogRuntime> | undefined;
	const runtimeOf = (): Promise<ModelCatalogRuntime> => {
		runtime ??= options.runtimeFactory(modelRuntimePaths(options.agentDir)).catch((err: unknown) => {
			runtime = undefined;
			throw err;
		});
		return runtime;
	};
	return {
		async push(): Promise<ModelInfo[]> {
			let models: ModelInfo[];
			try {
				const runtime = options.sessionRuntime?.() ?? (await runtimeOf());
				models = await readModelCatalog(runtime, allowNetwork);
				models = await withEnabledScope(runtime, models, options.enabledPatterns);
			} catch {
				models = [];
			}
			if (!options.transport.isClosed()) options.transport.send(buildModelsFrame(models));
			return models;
		},
		invalidate(): void {
			runtime = undefined;
		},
		async getModel(provider: string, id: string): Promise<unknown | undefined> {

			const session = options.sessionRuntime?.();
			if (session?.getModel) {
				try {
					const found = session.getModel(provider, id);
					if (found) return found;
				} catch {

				}
			}
			try {
				return (await runtimeOf()).getModel?.(provider, id);
			} catch {
				return undefined;
			}
		},
	};
}

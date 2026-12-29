import type { ModelMemoryPort } from "../../contracts/model-admin.js";
import type { SettingsStorePort } from "../../contracts/settings-store.js";

type MaintenanceStore = SettingsStorePort & {
	getProjectProviderKeys?(clientId: string, cwd: string): Record<string, string> | undefined;
	repointDeletedKeyEverywhere?(provider: string, deletedKeyName: string, newActive: string | null): number;
	repointDeletedKeyInDefault?(provider: string, deletedKeyName: string, newActive: string | null): void;
};

export function createModelMemory(store: SettingsStorePort): ModelMemoryPort {
	const host: MaintenanceStore = store;
	return {
		getProjectModel: (clientId, cwd, engine) => store.getProjectModel(clientId, cwd, engine),
		saveProjectModel: (clientId, cwd, modelId, engine) => store.saveProjectModel(clientId, cwd, modelId, engine),
		getProjectProviderKey: (clientId, cwd, provider) => store.getProjectProviderKey(clientId, cwd, provider),
		saveProjectProviderKey: (clientId, cwd, provider, keyName) =>
			store.saveProjectProviderKey(clientId, cwd, provider, keyName),
		deleteProjectProviderKey: (clientId, cwd, provider) => store.deleteProjectProviderKey(clientId, cwd, provider),
		getDefaultModel: (engine) => store.getDefaultModel(engine),
		saveDefaultModel: (modelId, engine) => store.saveDefaultModel(modelId, engine),
		getDefaultProviderKey: (provider) => store.getDefaultProviderKey(provider),
		saveDefaultProviderKey: (provider, keyName) => store.saveDefaultProviderKey(provider, keyName),

		getProjectProviderKeys: (clientId, cwd) => host.getProjectProviderKeys?.(clientId, cwd),
		repointDeletedKeyEverywhere: (provider, deletedKeyName, newActive) => {
			host.repointDeletedKeyEverywhere?.(provider, deletedKeyName, newActive);
		},
		repointDeletedKeyInDefault: (provider, deletedKeyName, newActive) => {
			host.repointDeletedKeyInDefault?.(provider, deletedKeyName, newActive);
		},
	};
}

import { ClientStateStore } from "./client-state.js";
import type { SettingsStorePort } from "./core/runtime/contracts/settings-store.js";

export function createCoreStateStore(filePath: string): SettingsStorePort {
	return new ClientStateStore(filePath);
}

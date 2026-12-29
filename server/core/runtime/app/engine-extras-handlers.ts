import type { EnginePermissionModePort } from "../contracts/engine-extras.js";
import { createEngineExtrasHandlers, type EngineExtrasHandlers } from "../domains/engine-extras/index.js";

export type { EngineExtrasHandlers };

export interface EngineExtrasRuntime {
	readonly options: {

		readonly enginePermissionMode?: () => EnginePermissionModePort | undefined;
	};
}

export function createEngineExtrasHandlersFor(runtime: EngineExtrasRuntime): EngineExtrasHandlers {
	return createEngineExtrasHandlers({
		permissionMode: () => runtime.options.enginePermissionMode?.(),
	});
}

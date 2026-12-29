import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { EnginePermissionModePort } from "../../contracts/engine-extras.js";

export interface EngineExtrasOptions {

	permissionMode?: () => EnginePermissionModePort | undefined;
}

export interface EngineExtrasHandlers {
	setClaudePermissionMode(mode: string): Promise<void>;
}

function required<T>(port: T | undefined, member: string): T {
	if (!port) throw new CoreEngineNotReadyError(member);
	return port;
}

export function createEngineExtrasHandlers(options: EngineExtrasOptions): EngineExtrasHandlers {
	const permission = (): EnginePermissionModePort => required(options.permissionMode?.(), "setClaudePermissionMode");

	return {

		setClaudePermissionMode(mode: string): Promise<void> {
			return permission().setMode(mode);
		},
	};
}

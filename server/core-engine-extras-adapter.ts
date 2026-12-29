import type { CoreEngineExtrasSinks } from "./core/runtime/app/core-engine.js";
import type { EnginePermissionModePort } from "./core/runtime/contracts/engine-extras.js";

export interface EnginePermissionModeTarget {
	setClaudePermissionMode(mode: string): Promise<void>;
}

function shapeOf<T extends object>(target: unknown, members: readonly (keyof T)[]): T | undefined {
	const candidate = target as Partial<Record<keyof T, unknown>> | undefined;
	if (!candidate) return undefined;
	const ok = members.every((member) => typeof candidate[member] === "function");
	return ok ? (candidate as T) : undefined;
}

const PERMISSION_MODE_MEMBERS = [
	"setClaudePermissionMode",
] as const satisfies readonly (keyof EnginePermissionModeTarget)[];

export interface CoreEnginePermissionSinks extends CoreEngineExtrasSinks {
	engine(): string;

	session(): unknown;
}

const CLAUDE_ENGINE = "claude";

function engineMismatch(what: string, expected: string, actual: string): Error {
	return new Error(`${what} is only available on the ${expected} engine: this connection runs the "${actual}" engine`);
}

function noSession(what: string, expected: string): Error {
	return new Error(`${what} is unavailable: this process has no live ${expected} session for this client`);
}

export function createCoreEnginePermissionMode(sinks: CoreEnginePermissionSinks): EnginePermissionModePort {
	const target = (): EnginePermissionModeTarget => {
		const engine = sinks.engine();
		if (engine !== CLAUDE_ENGINE) throw engineMismatch("setClaudePermissionMode", CLAUDE_ENGINE, engine);
		const session = shapeOf<EnginePermissionModeTarget>(sinks.session(), PERMISSION_MODE_MEMBERS);
		if (!session) throw noSession("setClaudePermissionMode", CLAUDE_ENGINE);
		return session;
	};

	return {
		setMode(mode: string): Promise<void> {
			return target().setClaudePermissionMode(mode);
		},
	};
}

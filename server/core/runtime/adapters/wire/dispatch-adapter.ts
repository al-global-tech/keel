import type { DispatchSession } from "../../engine-service.js";
import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import { DISPATCH_OPTIONAL_MEMBERS, DISPATCH_SURFACE, type DispatchSessionMember } from "./dispatch-surface.js";

export type DispatchHandler = (...args: never[]) => unknown;

export type NonFunctionMember = {
	[K in keyof DispatchSession]-?: NonNullable<DispatchSession[K]> extends DispatchHandler ? never : K;
}[keyof DispatchSession];

export type DispatchFunctionMember = Exclude<DispatchSessionMember, NonFunctionMember>;

export const DISPATCH_VALUE_MEMBERS = ["cwd", "workspaceRoots"] as const satisfies readonly NonFunctionMember[];

export type DispatchHandlers = Pick<DispatchSession, NonFunctionMember> &
	Partial<Record<DispatchFunctionMember, DispatchHandler>>;

export type DispatchValueMembers = Pick<DispatchSession, NonFunctionMember>;

const OPTIONAL_MEMBER_SET = new Set<string>(DISPATCH_OPTIONAL_MEMBERS);

function isValueMember(member: DispatchSessionMember): member is NonFunctionMember {
	return (DISPATCH_VALUE_MEMBERS as readonly string[]).includes(member);
}

function isOptionalMember(member: DispatchSessionMember): boolean {
	return OPTIONAL_MEMBER_SET.has(member);
}

function notImplemented(member: DispatchSessionMember): never {
	throw new CoreEngineNotReadyError(`dispatch.${member}`);
}

export function createDispatchSurfaceAdapter(
	handlers: DispatchHandlers,
	values?: () => DispatchValueMembers,
): DispatchSession {
	const surface: Record<string, unknown> = {};
	for (const member of DISPATCH_VALUE_MEMBERS) {
		Object.defineProperty(surface, member, {
			get: () => (values ? values()[member] : handlers[member]),
			enumerable: true,
			configurable: false,
		});
	}
	for (const member of DISPATCH_SURFACE) {
		if (isValueMember(member)) continue;
		const handler = handlers[member];
		if (handler !== undefined) {
			surface[member] = handler;
		} else if (!isOptionalMember(member)) {

			surface[member] = () => notImplemented(member);
		}
	}
	return surface as unknown as DispatchSession;
}

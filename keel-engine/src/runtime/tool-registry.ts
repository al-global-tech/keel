import type { CleanupFn, PluginDef } from "../kernel/types.js";
import type { CoreContentBlock, ModelTransport, ToolSchema } from "../transport/types.js";

export type ToolExposure = "direct" | "model-only" | "deferred" | "codemode" | "hidden";

export type ToolCapability = "fs:read" | "fs:write" | "exec" | "net" | "spawn";

const MUTATING_CAPABILITIES: readonly ToolCapability[] = ["fs:write", "exec", "spawn"];

export function isReadOnlyTool(def: Pick<ToolDef, "capabilities" | "readOnly">): boolean {
	if (def.capabilities) return !def.capabilities.some((cap) => MUTATING_CAPABILITIES.includes(cap));
	return def.readOnly === true;
}

export interface ToolResult {
	readonly content: readonly CoreContentBlock[];
	readonly isError?: boolean;
	readonly details?: unknown;
}

export interface ToolExecContext {
	readonly sessionId: string;
	readonly callId: string;
	readonly signal: AbortSignal;
}

export interface ToolDef<TArgs extends Record<string, unknown> = Record<string, unknown>> {
	readonly name: string;
	readonly namespace?: string;
	readonly description: string;
	readonly parameters: Record<string, unknown>;

	readonly capabilities?: readonly ToolCapability[];

	readonly readOnly?: boolean;
	readonly defaultExposure?: ToolExposure;
	readonly promptGuideline?: string;
	execute(args: TArgs, ctx: ToolExecContext): Promise<ToolResult>;
}

export interface ToolCallContext {
	readonly tool: ToolDef;
	readonly callId: string;
	args: Record<string, unknown>;
	readonly sessionId: string;
	readonly signal: AbortSignal;
}

export type ToolMiddleware = (call: ToolCallContext, next: () => Promise<ToolResult>) => Promise<ToolResult>;

export interface ToolPolicy {

	readonly required?: readonly string[];

	readonly allow?: readonly string[];

	readonly disabled?: readonly string[];

	readonly onDemand?: readonly string[];

	readonly promoted?: readonly string[];

	readonly readOnlyOnly?: boolean;

	readonly codemodeOnly?: boolean;
}

export interface ResolvedToolSet {
	readonly tools: readonly ToolDef[];
	readonly schemas: readonly ToolSchema[];
	readonly guidelines: readonly string[];
}

export class MissingToolError extends Error {
	readonly code = "missing_tool";
	readonly missing: readonly string[];

	constructor(missing: readonly string[]) {
		super(`Required tool(s) not registered in ToolRegistry: ${missing.join(", ")}`);
		this.name = "MissingToolError";
		this.missing = missing;
	}
}

export function textResult(text: string, isError = false, details?: unknown): ToolResult {
	return {
		content: [{ type: "text", text }],
		...(isError ? { isError: true } : {}),
		...(details !== undefined ? { details } : {}),
	};
}

export class ToolRegistry {
	private readonly defs = new Map<string, ToolDef>();
	private readonly middlewares: ToolMiddleware[] = [];

	register(def: ToolDef): CleanupFn {
		if (!def.name.trim()) throw new Error("Tool name must be non-empty");
		if (this.defs.has(def.name)) {
			throw new Error(`Duplicate tool registration: "${def.name}"`);
		}
		this.defs.set(def.name, def);
		return () => {
			if (this.defs.get(def.name) === def) {
				this.defs.delete(def.name);
			}
		};
	}

	use(middleware: ToolMiddleware): CleanupFn {
		this.middlewares.push(middleware);
		return () => {
			const idx = this.middlewares.indexOf(middleware);
			if (idx >= 0) this.middlewares.splice(idx, 1);
		};
	}

	get(name: string): ToolDef | undefined {
		return this.defs.get(name);
	}

	listAll(): readonly ToolDef[] {
		return [...this.defs.values()];
	}

	resolveActive(policy: ToolPolicy = {}): ResolvedToolSet {
		const missing: string[] = [];
		const checkExists = (names?: readonly string[]) => {
			for (const name of names ?? []) {
				if (!this.defs.has(name) && !missing.includes(name)) {
					missing.push(name);
				}
			}
		};
		checkExists(policy.required);
		checkExists(policy.allow);
		if (missing.length > 0) {
			throw new MissingToolError(missing);
		}

		const allowSet = policy.allow ? new Set(policy.allow) : null;
		const disabledSet = new Set(policy.disabled ?? []);
		const onDemandSet = new Set(policy.onDemand ?? []);
		const promotedSet = new Set(policy.promoted ?? []);

		const tools: ToolDef[] = [];
		const schemas: ToolSchema[] = [];
		const guidelines: string[] = [];

		for (const def of this.defs.values()) {
			if (allowSet && !allowSet.has(def.name)) continue;
			if (disabledSet.has(def.name)) continue;
			if (policy.readOnlyOnly && !isReadOnlyTool(def)) continue;
			if (policy.codemodeOnly && def.name !== "codemode" && def.name !== "tool_search") continue;

			const exposure = def.defaultExposure ?? "direct";
			if (exposure === "hidden") continue;
			if ((exposure === "deferred" || exposure === "codemode") && !promotedSet.has(def.name)) {
				continue;
			}
			if (onDemandSet.has(def.name) && !promotedSet.has(def.name)) {
				continue;
			}

			tools.push(def);
			schemas.push({
				name: def.name,
				description: def.description,
				parameters: def.parameters,
			});
			if (def.promptGuideline?.trim()) {
				guidelines.push(def.promptGuideline.trim());
			}
		}

		return { tools, schemas, guidelines };
	}

	async execute(
		input: {
			name: string;
			callId: string;
			args: Record<string, unknown>;
			sessionId: string;
			signal: AbortSignal;
		},
		transport?: ModelTransport,
	): Promise<ToolResult> {
		const def = this.defs.get(input.name);
		if (!def) {
			return textResult(`Tool not found: ${input.name}`, true);
		}

		let validatedArgs = input.args;
		if (transport) {
			try {
				validatedArgs = transport.validateToolArgs(
					{ name: def.name, description: def.description, parameters: def.parameters },
					input.callId,
					input.args,
				);
			} catch (error) {
				const msg = error instanceof Error ? error.message : String(error);
				return textResult(`Invalid arguments for tool "${def.name}": ${msg}`, true);
			}
		}

		const callCtx: ToolCallContext = {
			tool: def,
			callId: input.callId,
			args: validatedArgs,
			sessionId: input.sessionId,
			signal: input.signal,
		};

		const chain = [...this.middlewares];
		let idx = 0;
		const dispatch = async (): Promise<ToolResult> => {
			if (idx < chain.length) {
				const mw = chain[idx++]!;
				return mw(callCtx, dispatch);
			}
			return def.execute(callCtx.args, {
				sessionId: input.sessionId,
				callId: input.callId,
				signal: input.signal,
			});
		};

		try {
			return await dispatch();
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			return textResult(`Tool "${def.name}" failed: ${msg}`, true);
		}
	}
}

export function createToolRegistryPlugin(): PluginDef {
	return {
		id: "core-tools",
		description: "ToolRegistry service with strict resolution and middleware chain",
		provides: ["tools"],
		apply(ctx) {
			ctx.provide("tools", new ToolRegistry());
		},
	};
}

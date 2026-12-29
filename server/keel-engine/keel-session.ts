import {
	AgentSession,
	type ModelRef,
	type PluginHost,
	type ThinkingLevel,
	type ToolPolicy,
	type Transcript,
} from "../../keel-engine/src/index.js";

export interface KeelPolicySettings {
	readonly disabledAgentTools?: readonly string[];
	readonly disabledPluginTools?: readonly string[];
	readonly toolLazyLoading?: boolean;
	readonly toolOnDemandTools?: readonly string[];
	readonly codemodeMode?: string;
}

export function resolveDisabledTools(input: {
	readonly settings: KeelPolicySettings;
	readonly hostToolNames: readonly string[];
	readonly extraDisabled?: readonly string[];
}): string[] {
	const hostNames = new Set(input.hostToolNames);
	return [
		...new Set([
			...(input.settings.disabledAgentTools ?? []),
			...(input.settings.disabledPluginTools ?? []),
			...(input.extraDisabled ?? []),
		]),
	].filter((name) => !hostNames.has(name));
}

export function buildToolPolicy(input: {
	readonly settings: KeelPolicySettings;
	readonly disabled: readonly string[];
}): ToolPolicy {
	const onDemand = input.settings.toolLazyLoading ? [...(input.settings.toolOnDemandTools ?? [])] : [];
	const codemodeOnly = input.settings.codemodeMode === "only";
	return {
		...(input.disabled.length > 0 ? { disabled: [...input.disabled] } : {}),
		...(onDemand.length > 0 ? { onDemand } : {}),
		...(codemodeOnly ? { codemodeOnly: true } : {}),
	};
}

export interface KeelSessionInput {
	readonly id: string;
	readonly cwd: string;
	readonly host: PluginHost;

	readonly model: ModelRef | null;
	readonly thinkingLevel?: ThinkingLevel;
	readonly transcript: Transcript;
	readonly policy: ToolPolicy;
	readonly getContextSettings: () => {
		readonly softCapTokens?: number;
		readonly autoCompactionInstructions?: string;
	};

	readonly getRetrySettings?: () => { readonly maxRetries?: number } | undefined;
}

export function createKeelSession(input: KeelSessionInput): AgentSession {
	const session = new AgentSession({
		id: input.id,
		cwd: input.cwd,
		host: input.host,
		model: input.model ?? { provider: "pending", id: "default" },
		thinkingLevel: input.thinkingLevel,
		transcript: input.transcript,
		getContextSettings: input.getContextSettings,
		...(input.getRetrySettings ? { getRetrySettings: input.getRetrySettings } : {}),
	});
	session.setPolicy(input.policy);
	return session;
}

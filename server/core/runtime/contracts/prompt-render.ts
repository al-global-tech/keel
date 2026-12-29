export interface LazySettingsSnapshot {
	toolLazyLoading?: boolean;
	toolOnDemandTools?: unknown;
}

export interface LazyCatalogInput {

	resident: readonly string[];

	catalog: readonly string[];
}

export interface PromptRenderInput {

	cwd: string;
	clientId: string;
	conversationId: string;

	botId?: string;

	agentProfile?: import("./agent-profile.js").ConversationAgentProfile;
	tools?: LazyCatalogInput;
}

export interface PromptRenderPort {
	render(input: PromptRenderInput): string | undefined;
}

export interface LazyCatalogProbe {

	session: object;

	all: readonly string[];

	active: readonly string[];

	deferred: readonly string[];
	settings: LazySettingsSnapshot;

	allowed?: readonly string[];
}

export type LazyCatalogResolve = (probe: LazyCatalogProbe) => LazyCatalogInput | undefined;

export interface PromptRenderHost {
	port: PromptRenderPort;
	clientId: string;
	settings(): LazySettingsSnapshot;
	catalog: LazyCatalogResolve;
}

export type PromptRenderBinding = PromptRenderHost & {
	conversationId: string;
	botId?: string | (() => string | undefined);
	agentProfile?:
		| import("./agent-profile.js").ConversationAgentProfile
		| (() => import("./agent-profile.js").ConversationAgentProfile | undefined);
};

export interface PromptRenderCapable {
	promptRender?: PromptRenderPort;
}

import type { ServerLang } from "../i18n.js";
import type { ServerMessage, UiModelConfigEntry, UiProviderConfig } from "../../../../shared/protocol.js";

export interface ModelMemoryPort {
	getProjectModel(clientId: string, cwd: string, engine: string): string | undefined;
	saveProjectModel(clientId: string, cwd: string, modelId: string, engine: string): void;
	getProjectProviderKey(clientId: string, cwd: string, provider: string): string | undefined;
	saveProjectProviderKey(clientId: string, cwd: string, provider: string, keyName: string): void;
	deleteProjectProviderKey(clientId: string, cwd: string, provider: string): void;
	getDefaultModel(engine: string): string | undefined;
	saveDefaultModel(modelId: string, engine: string): void;
	getDefaultProviderKey(provider: string): string | undefined;
	saveDefaultProviderKey(provider: string, keyName: string): void;

	getProjectProviderKeys?(clientId: string, cwd: string): Record<string, string> | undefined;

	repointDeletedKeyEverywhere?(provider: string, deletedKeyName: string, newActive: string | null): void;

	repointDeletedKeyInDefault?(provider: string, deletedKeyName: string, newActive: string | null): void;
}

export interface ProjectKeyPins {

	remember(provider: string, keyName: string): void;

	forget(provider: string): void;

	repointDeleted(provider: string, deletedKeyName: string, newActive: string | null): void;
}

export interface ModelAdminPort {
	listProviderKeys(): void;
	setProviderApiKey(provider: string, apiKey: string): Promise<void>;
	addProviderKey(provider: string, apiKey: string, name?: string): Promise<void>;
	activateProviderKey(provider: string, keyName: string, opts?: { silent?: boolean }): Promise<boolean>;
	removeProviderKey(provider: string, keyName: string): Promise<void>;
	clearProviderApiKey(provider: string): Promise<void>;
	getActiveKeyName(provider: string): string | null;
	hasProviderKey(provider: string, keyName: string): boolean;

	listProviders(): Promise<void>;
	listModelsConfig(): Promise<void>;
	reloadModelsConfig(): Promise<void>;
	saveModelConfig(providerId: string, config: UiProviderConfig): Promise<void>;
	deleteModelConfig(providerId: string): Promise<void>;
	cloneProvider(providerId: string, reqId: number): Promise<void>;

	fetchModelsList(
		reqId: number,
		baseUrl: string,
		apiKey?: string,
		authHeader?: boolean,
		api?: string,
		lang?: () => ServerLang,
		providerId?: string,
	): Promise<void>;
	testConnection(
		reqId: number,
		baseUrl: string,
		apiKey?: string,
		authHeader?: boolean,
		api?: string,
		lang?: () => ServerLang,
		providerId?: string,
	): Promise<void>;
	refreshProviderModels(providerId: string, reqId: number, lang?: () => ServerLang): Promise<void>;
	refreshBuiltinModels(reqId: number): Promise<void>;
	appendBuiltinModel(providerId: string, model: UiModelConfigEntry, reqId: number): Promise<void>;
	enrichModels(
		reqId: number,
		ids: string[],
		hints: Record<string, string> | undefined,
		lang?: () => ServerLang,
	): Promise<void>;
	abortEnrichModels(reqId?: number): void;

	startProviderOAuth(provider: string): string | null;
	replyProviderOAuth(flowId: string, promptId: string, value: string): void;
	cancelProviderOAuth(flowId: string): void;
	listProviderOAuthFlows(): void;
	logoutProviderOAuth(provider: string): Promise<void>;
}

export interface ModelAdminSinks {
	emit(msg: ServerMessage): void;
	flushSnapshot(): void;
	isDisposed(): boolean;
	pushModels(): Promise<void>;
}

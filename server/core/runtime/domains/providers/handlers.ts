import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { ModelAdminPort, ProjectKeyPins } from "../../contracts/model-admin.js";
import type { ServerLang } from "../../i18n.js";
import type { UiModelConfigEntry, UiProviderConfig } from "../../../../../shared/protocol.js";

export interface ProviderHandlersOptions {

	modelAdmin?: ModelAdminPort;

	projectKeys?: ProjectKeyPins;

	getLang(): ServerLang;
}

export interface ProviderHandlers {
	setProviderApiKey(provider: string, apiKey: string): Promise<void>;
	clearProviderApiKey(provider: string): Promise<void>;
	startProviderOAuth(provider: string): void;
	replyProviderOAuth(flowId: string, promptId: string, value: string): void;
	cancelProviderOAuth(flowId: string): void;
	listProviderOAuthFlows(): void;
	logoutProviderOAuth(provider: string): Promise<void>;
	listModelsConfig(): Promise<void>;
	reloadModelsConfig(): Promise<void>;
	saveModelConfig(providerId: string, config: unknown): Promise<void>;
	deleteModelConfig(providerId: string): Promise<void>;
	listProviders(): Promise<void>;
	listProviderKeys(): void;
	addProviderKey(provider: string, apiKey: string, name?: string): Promise<void>;
	activateProviderKey(provider: string, keyName: string): Promise<void>;
	removeProviderKey(provider: string, keyName: string): Promise<void>;
	fetchModelsList(
		reqId: number,
		baseUrl: string,
		apiKey?: string,
		authHeader?: boolean,
		api?: string,
		providerId?: string,
	): Promise<void>;
	testModelConnection(
		reqId: number,
		baseUrl: string,
		apiKey?: string,
		authHeader?: boolean,
		api?: string,
		providerId?: string,
	): Promise<void>;
	refreshProviderModels(providerId: string, reqId: number): Promise<void>;
	refreshBuiltinModels(reqId: number): Promise<void>;
	appendBuiltinModel(providerId: string, model: unknown, reqId: number): Promise<void>;
	cloneProvider(provider: string, reqId: number): Promise<void>;
	enrichModels(reqId: number, ids: string[], hints?: Record<string, string>): Promise<void>;
	abortEnrichModels(reqId?: number): void;
}

export function createProviderHandlers(options: ProviderHandlersOptions): ProviderHandlers {
	const lang = (): ServerLang => options.getLang();
	const port = (what: string): ModelAdminPort => {
		const admin = options.modelAdmin;
		if (!admin) throw new CoreEngineNotReadyError(what);
		return admin;
	};

	const pins = (): ProjectKeyPins | undefined => options.projectKeys;
	return {
		setProviderApiKey: (provider, apiKey) => port("setProviderApiKey").setProviderApiKey(provider, apiKey),
		clearProviderApiKey: (provider) => port("clearProviderApiKey").clearProviderApiKey(provider),

		startProviderOAuth: (provider) => void port("startProviderOAuth").startProviderOAuth(provider),
		replyProviderOAuth: (flowId, promptId, value) =>
			port("replyProviderOAuth").replyProviderOAuth(flowId, promptId, value),
		cancelProviderOAuth: (flowId) => port("cancelProviderOAuth").cancelProviderOAuth(flowId),
		listProviderOAuthFlows: () => port("listProviderOAuthFlows").listProviderOAuthFlows(),
		logoutProviderOAuth: (provider) => port("logoutProviderOAuth").logoutProviderOAuth(provider),
		listModelsConfig: () => port("listModelsConfig").listModelsConfig(),
		reloadModelsConfig: () => port("reloadModelsConfig").reloadModelsConfig(),

		saveModelConfig: (providerId, config) =>
			port("saveModelConfig").saveModelConfig(providerId, config as UiProviderConfig),
		deleteModelConfig: (providerId) => port("deleteModelConfig").deleteModelConfig(providerId),
		listProviders: () => port("listProviders").listProviders(),
		listProviderKeys: () => port("listProviderKeys").listProviderKeys(),
		addProviderKey: (provider, apiKey, name) => port("addProviderKey").addProviderKey(provider, apiKey, name),

		activateProviderKey: (provider, keyName) => {
			const admin = port("activateProviderKey");
			const target = pins();
			return admin.activateProviderKey(provider, keyName).then((ok) => {
				if (!target) return;
				if (ok) target.remember(provider, keyName);
				else target.forget(provider);
			});
		},

		removeProviderKey: (provider, keyName) => {
			const admin = port("removeProviderKey");
			const target = pins();
			return admin.removeProviderKey(provider, keyName).then(() => {
				target?.repointDeleted(provider, keyName, admin.getActiveKeyName(provider));
			});
		},

		fetchModelsList: (reqId, baseUrl, apiKey, authHeader, api, providerId) =>
			port("fetchModelsList").fetchModelsList(reqId, baseUrl, apiKey, authHeader, api, lang, providerId),
		testModelConnection: (reqId, baseUrl, apiKey, authHeader, api, providerId) =>
			port("testModelConnection").testConnection(reqId, baseUrl, apiKey, authHeader, api, lang, providerId),
		refreshProviderModels: (providerId, reqId) =>
			port("refreshProviderModels").refreshProviderModels(providerId, reqId, lang),
		refreshBuiltinModels: (reqId) => port("refreshBuiltinModels").refreshBuiltinModels(reqId),
		appendBuiltinModel: (providerId, model, reqId) =>
			port("appendBuiltinModel").appendBuiltinModel(providerId, model as UiModelConfigEntry, reqId),
		cloneProvider: (provider, reqId) => port("cloneProvider").cloneProvider(provider, reqId),
		enrichModels: (reqId, ids, hints) => port("enrichModels").enrichModels(reqId, ids, hints, lang),
		abortEnrichModels: (reqId) => port("abortEnrichModels").abortEnrichModels(reqId),
	};
}

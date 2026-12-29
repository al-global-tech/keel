import type { Express } from "express";

import {
	ALL_AGENT_TOOL_ENTRIES,
	effectiveDisabledAgentTools,
	isToolSupportedOnPlatform,
} from "../../../shared/tool-catalog.js";
import { createBotDraftRunner } from "../../bot-draft-runner.js";
import { setBotChatHost } from "../../device-center/bot-chat.js";
import { setAgentBotHost } from "../../device-center/bot-creation-tool.js";
import { createBotDraftStore, normalizeBotDraft } from "../../device-center/bot-drafts.js";
import { startBotMemoryMaintenance } from "../../device-center/bot-memory-scheduler.js";
import { createLocalBotRegistry } from "../../device-center/bots.js";
import { setDeviceCollabService } from "../../device-center/collab-tool.js";
import { createDeviceConnector } from "../../device-center/connector.js";
import { createDeviceDesktop } from "../../device-center/desktop.js";
import { createGroupRouterRuntime } from "../../device-center/group-router-runtime.js";
import { createGroupRouterWorker } from "../../device-center/group-router-worker.js";
import { installLocalDeviceCenter, requestDeviceHub } from "../../device-center/local.js";
import { createDeviceRuntime } from "../../device-center/runtime.js";
import { createGroupRouterModelDirectory } from "../../group-router-models.js";
import type { ClientStateStore } from "../../client-state.js";
import type { McpProjectRuntimeRegistry } from "../../mcp-project-runtime.js";
import type { RequestAuth } from "../request-auth/index.js";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

import type { DeviceLanAccess } from "../../device-center/device-lan-access.js";

export interface DeviceCenterRuntimeDeps {
	deviceLanAccess: DeviceLanAccess;
	app: Express;
	getAuthToken: () => string;
	tokenOk: RequestAuth["tokenOk"];
	dataDir: string;
	cwd: string;
	sharedStateStore: ClientStateStore;
	getMcpProjects: () => McpProjectRuntimeRegistry;
	getGroupRouterModels: () => ReturnType<typeof createGroupRouterModelDirectory>;

	allowHosts: string[];
	allowOrigins: string[];
	port: number;
}

export async function createDeviceCenterRuntime(deps: DeviceCenterRuntimeDeps): Promise<{
	deviceDesktop: ReturnType<typeof createDeviceDesktop>;
	deviceBots: Awaited<ReturnType<typeof createLocalBotRegistry>>;
	deviceBotDrafts: ReturnType<typeof createBotDraftStore>;
	deviceCenter: Awaited<ReturnType<typeof installLocalDeviceCenter>>;
}> {
	const {
		app,
		getAuthToken,
		tokenOk,
		dataDir,
		cwd,
		sharedStateStore,
		getMcpProjects,
		getGroupRouterModels,
		deviceLanAccess,
		allowHosts,
		allowOrigins,
		port,
	} = deps;

	const deviceDesktop = createDeviceDesktop({
		app,
		dataDir,
		authorize: (req) => !getAuthToken() || tokenOk(req),
	});
	const deviceBots = await createLocalBotRegistry(dataDir);
	const deviceBotDrafts = createBotDraftStore(dataDir);
	const deviceCenter = await installLocalDeviceCenter({
		app,
		dataDir,
		bots: deviceBots,
		botDrafts: deviceBotDrafts,

		draftBotFromRequest: createBotDraftRunner({
			agentDir: getAgentDir(),
			cwd: cwd || dataDir,
			model: () => {
				const settings = sharedStateStore.getSettingsSnapshot("");
				return settings.botDraftModel ?? sharedStateStore.getDefaultModel("pi");
			},
			thinking: () => sharedStateStore.getSettingsSnapshot("").botDraftThinking,
			allowedTools: new Set(
				ALL_AGENT_TOOL_ENTRIES.map((tool) => tool.name).filter((name) => isToolSupportedOnPlatform(name)),
			),
			create: (input, createdBy) => deviceBotDrafts.create(input, createdBy),
		}),
		allowHosts,
		// dev 的 Vite 代理（页面 origin ≠ 后端 Host）由这里显式放行；生产反向代理通常同源。
		allowOrigins,
		lanAccess: deviceLanAccess,
		getGlobalPromptOverrides: () => sharedStateStore.getSettings("").promptOverrides,
		botCatalog: {
			defaultCwd: cwd,
			dataDir,
			models: async (signal) => {
				signal.throwIfAborted();
				const models = await getGroupRouterModels().listGroupRouterModels(signal);
				signal.throwIfAborted();
				return models;
			},
			projects: () => sharedStateStore.getRecentProjects(""),
			defaultModel: () => sharedStateStore.getDefaultModel("pi"),
			defaultTools: () => {
				const disabled = new Set(effectiveDisabledAgentTools(sharedStateStore.getSettingsSnapshot("")));
				return ALL_AGENT_TOOL_ENTRIES.filter(
					(tool) => !disabled.has(tool.name) && isToolSupportedOnPlatform(tool.name),
				).map((tool) => tool.name);
			},
			peekMcpBridge: (bridgeCwd) => getMcpProjects().peekBridge(bridgeCwd),
		},
		async connect(config, syncBots) {
			const localOrigin = `http://127.0.0.1:${port}`;
			const runtime = createDeviceRuntime({
				config,
				localOrigin,
				localAuthToken: getAuthToken(),
				dataDir,
				bots: deviceBots,
			});
			setDeviceCollabService(runtime.collabService);
			const connector = createDeviceConnector({
				hubUrl: config.hubUrl,
				deviceId: config.deviceId,
				credential: config.credential,
				localOrigin,
				localAuthToken: getAuthToken(),
				recovery: runtime.recovery,
				reportOutbox: runtime.reportOutbox,
				onTask: runtime.onTask,
				onSteer: (taskId, text) => runtime.steerTask(taskId, text),
				onInteractionAnswer: (answer) => runtime.answerTaskInteraction(answer.taskId, answer.attemptId, answer),
				onConnect: syncBots,
				onCommand: async (action, payload, signal) => {
					if (action === "group_router_models") {
						const models = await getGroupRouterModels().listGroupRouterModels(signal);
						return {
							models: models.map((model) => ({
								...model,
								id: model.id.startsWith(`${model.provider}/`) ? model.id.slice(model.provider.length + 1) : model.id,
							})),
						};
					}
					return runtime.onCommand(action, payload, signal);
				},
				onDisconnect: () => {
					void runtime
						.onDisconnect()
						.catch(() => console.warn("[device-center] Task stop was not confirmed; project remains locked"));
				},
			});
			const routerAbort = new AbortController();
			const routerConfig = { ...config };
			const routerRuntime = createGroupRouterRuntime({
				getModelRuntime: (signal) => getGroupRouterModels().getGroupRouterModelRuntime(signal),
			});
			const routerWorker = createGroupRouterWorker({
				request: (path, method, body) =>
					requestDeviceHub(routerConfig, path, method, body, { signal: routerAbort.signal }),
				run: (job, context, signal) => routerRuntime.runGroupRouter({ job, context, signal }),
			});
			routerWorker.start();
			return {
				isConnected: connector.isOnline,
				runtime,
				async close() {
					routerWorker.close();
					routerAbort.abort();
					setDeviceCollabService(undefined);
					connector.close();
					await runtime.close();
				},
			};
		},
	});

	const botMemoryMaintenance = startBotMemoryMaintenance({
		dataDir,
		bots: deviceBots,
		onError: (botId, error) => console.warn(`[agent-bot] memory maintenance failed for ${botId}`, error),
	});
	void botMemoryMaintenance;

	setBotChatHost({

		resolve: async (botId) => (await deviceBots.list()).find((bot) => bot.id === botId),
		dataDir,
		isBusy: (botId) => deviceBots.busy(botId),

		acquireLease: (botId) => deviceBots.acquire(botId),
	});

	setAgentBotHost({
		draft: async (input) => {
			const allowed = new Set(ALL_AGENT_TOOL_ENTRIES.map((tool) => tool.name));
			return deviceBotDrafts.create(normalizeBotDraft(input, allowed, "model"), "model");
		},
		list: () => deviceBotDrafts.list(),
		cancel: (id) => deviceBotDrafts.discard(id),
	});

	return { deviceDesktop, deviceBots, deviceBotDrafts, deviceCenter };
}

import type { EngineService } from "../engine-service.js";
import type { SettingsStorePort } from "../contracts/settings-store.js";
import type { PluginAgentToolFilter } from "../adapters/tools/plugin-agent-tools.js";
import type { Conversation } from "../kernel/conversation/index.js";
import type { ClientRuntime } from "./client-runtime.js";
import type { PluginToolsBinder } from "./plugin-tools-binder.js";

export interface PluginRefreshHost {

	runtimes: ReadonlyMap<string, ClientRuntime>;

	pluginTools: PluginToolsBinder;

	pluginToolsProvider?: EngineService["pluginToolsProvider"];
	stateStore: SettingsStorePort;
}

export function pluginToolFilter(host: PluginRefreshHost, clientId: string, conv: Conversation): PluginAgentToolFilter {
	const settings = host.stateStore.getSettingsSnapshot(clientId);
	const preset = host.runtimes.get(clientId)?.options.presets?.agentPresetOf(conv.id);
	return {
		tools: (host.pluginToolsProvider?.(conv.meta.cwd) ?? []) as PluginAgentToolFilter["tools"],
		...(preset ? { preset } : {}),
		disabledPluginTools: settings.disabledPluginTools,
		disabledPlugins: settings.disabledPlugins,
	};
}

export function applyPluginAgentTools(host: PluginRefreshHost): void {
	for (const [clientId, runtime] of host.runtimes) {
		for (const conv of runtime.registry.list()) {
			const opened = runtime.options.sessions?.get(conv.id);
			if (!opened) continue;
			host.pluginTools.syncInto(clientId, conv.id, opened.session, pluginToolFilter(host, clientId, conv));
		}
	}
}

export function applyPluginCommandCatalog(host: PluginRefreshHost): void {
	for (const runtime of host.runtimes.values()) void runtime.options.slashCommands?.()?.push();
}

export function refreshBackgroundServers(host: PluginRefreshHost): void {
	for (const runtime of host.runtimes.values()) runtime.options.background?.()?.refreshBgTasks();
}

import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { McpOAuthMessage, PluginsPort } from "../../contracts/plugins.js";
import type { McpScope, UiMcpServer } from "../../../../../shared/protocol.js";

export interface PluginsHandlersOptions {

	plugins?: () => PluginsPort | undefined;

	pushSettings?(): void;
}

export interface PluginsHandlers {
	saveMcpServer(server: UiMcpServer, prevName?: string, prevScope?: McpScope): Promise<void>;
	deleteMcpServer(name: string, scope: McpScope): Promise<void>;
	toggleMcpServer(name: string, scope: McpScope, enabled: boolean): Promise<void>;
	reloadMcp(): Promise<void>;
	handleMcpOAuth(msg: McpOAuthMessage): Promise<void>;
	installSkill(name: string, scope: "global" | "project", content: string): Promise<void>;
	uninstallSkill(name: string, scope: "global" | "project"): Promise<void>;
	fetchMcpMarket(source?: string, query?: string, page?: number, refresh?: boolean): Promise<void>;
	fetchSkillMarket(repo?: string, refresh?: boolean): Promise<void>;
	fetchSkillContent(repo: string, skillId: string): Promise<void>;
	enableInstalledPlugin(pluginId: string): Promise<boolean>;
	checkPluginUpdates(manual?: boolean, id?: string): Promise<void>;
	checkUpdate(): Promise<void>;
	checkUpdatesAll(force?: boolean): Promise<void>;
}

export function createPluginsHandlers(options: PluginsHandlersOptions): PluginsHandlers {
	const port = (what: string): PluginsPort => {
		const plugins = options.plugins?.();
		if (!plugins) throw new CoreEngineNotReadyError(what);
		return plugins;
	};
	const pushSettings = (): void => {
		try {
			options.pushSettings?.();
		} catch {

		}
	};

	return {

		saveMcpServer(server: UiMcpServer, prevName?: string, prevScope?: McpScope): Promise<void> {
			const mcp = port("saveMcpServer");
			return mcp.saveMcpServer(server, prevName, prevScope).then(pushSettings);
		},
		deleteMcpServer(name: string, scope: McpScope): Promise<void> {
			const mcp = port("deleteMcpServer");
			return mcp.deleteMcpServer(name, scope).then(pushSettings);
		},
		toggleMcpServer(name: string, scope: McpScope, enabled: boolean): Promise<void> {
			const mcp = port("toggleMcpServer");
			return mcp.toggleMcpServer(name, scope, enabled).then(pushSettings);
		},
		reloadMcp(): Promise<void> {
			const mcp = port("reloadMcp");
			return mcp.reloadMcp().then(pushSettings);
		},
		handleMcpOAuth: (msg) => port("handleMcpOAuth").handleMcpOAuth(msg),

		installSkill(name: string, scope: "global" | "project", content: string): Promise<void> {
			const skills = port("installSkill");
			return skills.installSkill(name, scope, content).then(pushSettings);
		},
		uninstallSkill(name: string, scope: "global" | "project"): Promise<void> {
			const skills = port("uninstallSkill");
			return skills.uninstallSkill(name, scope).then(pushSettings);
		},

		fetchMcpMarket: (source, query, page, refresh) =>
			port("fetchMcpMarket").fetchMcpMarket(source, query, page, refresh),
		fetchSkillMarket: (repo, refresh) => port("fetchSkillMarket").fetchSkillMarket(repo, refresh),
		fetchSkillContent: (repo, skillId) => port("fetchSkillContent").fetchSkillContent(repo, skillId),

		enableInstalledPlugin: (pluginId) => port("enableInstalledPlugin").enableInstalledPlugin(pluginId),
		checkPluginUpdates: (manual, id) => port("checkPluginUpdates").checkPluginUpdates(manual, id),
		checkUpdate: () => port("checkUpdate").checkUpdate(),
		checkUpdatesAll: (force) => port("checkUpdatesAll").checkUpdatesAll(force),
	};
}

import type { ClientMessage, McpScope, UiMcpServer } from "../../../../shared/protocol.js";

export type McpOAuthMessage = Extract<
	ClientMessage,
	{ type: "mcp_oauth_start" | "mcp_oauth_finish" | "mcp_oauth_status" | "mcp_oauth_cancel" }
>;

export interface McpServerInventory {
	servers: UiMcpServer[];
	globalPath: string;
	projectPath: string;
}

export interface PluginsPort {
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

	listMcpServers?(cwd?: string): McpServerInventory;

	broadcastMcpServers?(cwd?: string): void;

	dispose?(): void;
}

export interface CoreMcpProjectsPort {
	retain(cwd: string): () => void;
	prepare(cwd: string): Promise<unknown>;
}

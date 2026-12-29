import type { McpManageToolHost } from "./mcp-agent-tool.js";
import type { McpBridge } from "./mcp-bridge.js";
import { checkMcpServer, deleteMcpServer, installMcpServer, listAllMcpServers } from "./mcp-manager.js";
import type { McpScope } from "../shared/protocol.js";

export interface McpManageHostOptions {
	agentDir: string;
	dataDir: string;
	cwd: string;
	bridge?: () => McpBridge | undefined;
	prepare?: () => Promise<unknown>;
	reload?: (scope: McpScope) => Promise<void>;
	afterChange?: () => void | Promise<void>;
}

export function createMcpManageToolHost(options: McpManageHostOptions): McpManageToolHost {
	const base = () => ({
		agentDir: options.agentDir,
		cwd: options.cwd,
		dataDir: options.dataDir,
		bridge: options.bridge?.(),
	});
	const list = () => listAllMcpServers(base());

	return {
		listServers: () => list(),
		checkServer: (query: string) => checkMcpServer({ ...base(), query }),
		async installServer(spec) {
			await options.prepare?.();
			const res = await installMcpServer({ ...base(), spec });
			if (res.ok) {
				await options.reload?.(res.scope ?? "project");

				const server = list().servers.find((s) => s.name === res.name && s.scope === res.scope);
				if (server) Object.assign(res, { server, status: server.status, tools: server.tools, error: server.error });
				await options.afterChange?.();
			}
			return res;
		},
		async removeServer(name: string, scope?: McpScope) {
			const targetScope: McpScope = scope ?? checkMcpServer({ ...base(), query: name }).server?.scope ?? "project";
			const res = await deleteMcpServer({ ...base(), name, scope: targetScope });
			if (res.ok) {
				await options.reload?.(targetScope);
				await options.afterChange?.();
			}
			return res;
		},
		async reloadServers() {
			await options.reload?.("global");
			await options.afterChange?.();
			return { servers: list().servers };
		},
	};
}

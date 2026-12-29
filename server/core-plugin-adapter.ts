import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { McpOAuthMessage, McpServerInventory, PluginsPort } from "./core/runtime/contracts/plugins.js";
import type { CorePluginsSinks } from "./core/runtime/app/core-engine.js";
import type { McpScope, ServerMessage, UiMcpServer } from "../shared/protocol.js";
import type { McpBridge } from "./mcp-bridge.js";
import {
	deleteMcpServer as deleteMcpServerFile,
	listAllMcpServers,
	saveMcpServer as saveMcpServerFile,
	toggleMcpServer as toggleMcpServerFile,
} from "./mcp-manager.js";
import { McpOAuthUi } from "./mcp-oauth-ui.js";
import { fetchRemoteMcpMarket, fetchRemoteSkillContent, fetchRemoteSkillMarket } from "./market-service.js";
import { discoverDiskSkills, readSkillInstruction } from "./skill-discovery.js";
import { enablePluginAfterInstall } from "./plugin-installer.js";
import { createUpdateChecker } from "./update-service.js";
import { getAppVersion } from "./pkg-info.js";
import { publishCorePluginsHandle, releaseCorePluginsHandle } from "./core-plugins-handle.js";

export interface CoreMcpProjectRuntime {
	peekBridge(cwd: string): McpBridge | undefined;
	reload(cwd: string, scope: "project" | "global"): Promise<void>;
}

export interface CorePluginsAdapterOptions extends CorePluginsSinks {

	agentDir: string;
	dataDir: string;

	piSdkVersion: string;

	mcpProjects?: () => CoreMcpProjectRuntime | undefined;
}

export function createCorePlugins(options: CorePluginsAdapterOptions): PluginsPort {
	const emit = (msg: ServerMessage): void => {
		if (options.isDisposed()) return;
		options.emit(msg);
	};
	const notice = (level: "info" | "warning" | "error", text: string, textEn: string): void => {
		emit({ type: "notice", level, text, textEn });
	};
	const projects = (): CoreMcpProjectRuntime | undefined => options.mcpProjects?.();
	const listServers = (cwd: string) =>
		listAllMcpServers({
			agentDir: options.agentDir,
			cwd,
			dataDir: options.dataDir,
			bridge: projects()?.peekBridge(cwd),
		});

	const listMcpServers = (cwd?: string): McpServerInventory => listServers(cwd ?? options.getCwd());
	const broadcastMcpServers = (cwd: string): void => {
		const data = listServers(cwd);
		emit({
			type: "mcp_servers",
			servers: data.servers,
			globalConfigPath: data.globalPath,
			projectConfigPath: data.projectPath,
		});

		emit({ type: "extension_inventory_changed" });
	};

	const skillBaseDir = (scope: "global" | "project"): string =>
		scope === "global" ? join(options.agentDir, "skills") : join(options.getCwd(), ".pi", "skills");

	const oauth = new McpOAuthUi();

	const handle = publishCorePluginsHandle({
		listMcpServers,
		reloadSession: () => options.reloadSession(),
	});
	const updater = createUpdateChecker({
		agentDir: options.agentDir,
		dataDir: options.dataDir,

		getAppVersion: () => getAppVersion(),
		getCwd: () => options.getCwd(),
		getLang: () => options.getLang(),
		emit,
		includePiCore: true,
		getSdkVersion: () => options.piSdkVersion,
	});

	return {
		listMcpServers,
		broadcastMcpServers: (cwd) => broadcastMcpServers(cwd ?? options.getCwd()),

		dispose(): void {
			oauth.dispose();
			releaseCorePluginsHandle(handle);
		},

		async saveMcpServer(server: UiMcpServer, prevName?: string, prevScope?: McpScope): Promise<void> {
			const cwd = options.getCwd();
			const res = await saveMcpServerFile({
				agentDir: options.agentDir,
				cwd,
				dataDir: options.dataDir,
				server,
				prevName,
				prevScope,
			});
			if (!res.ok) {
				notice("error", res.error || "保存 MCP 服务器失败", res.error || "Failed to save MCP server");
				return;
			}
			await projects()?.reload(cwd, server.scope === "global" || prevScope === "global" ? "global" : "project");
			broadcastMcpServers(cwd);
		},

		async deleteMcpServer(name: string, scope: McpScope): Promise<void> {
			const cwd = options.getCwd();
			const res = await deleteMcpServerFile({
				agentDir: options.agentDir,
				cwd,
				dataDir: options.dataDir,
				name,
				scope,
			});
			if (!res.ok) {
				notice("error", res.error || "删除 MCP 服务器失败", res.error || "Failed to delete MCP server");
				return;
			}
			await projects()?.reload(cwd, scope);
			broadcastMcpServers(cwd);
		},

		async toggleMcpServer(name: string, scope: McpScope, enabled: boolean): Promise<void> {
			const cwd = options.getCwd();
			const res = await toggleMcpServerFile({
				agentDir: options.agentDir,
				cwd,
				dataDir: options.dataDir,
				name,
				scope,
				enabled,
			});
			if (!res.ok) {
				notice("error", res.error || "切换 MCP 服务器状态失败", res.error || "Failed to toggle MCP server");
				return;
			}
			await projects()?.reload(cwd, scope);
			broadcastMcpServers(cwd);
		},

		async reloadMcp(): Promise<void> {
			const cwd = options.getCwd();
			await projects()?.reload(cwd, "global");
			broadcastMcpServers(cwd);
			notice("info", "已重新加载所有 MCP 服务器", "Reloaded all MCP servers");
		},

		async handleMcpOAuth(msg: McpOAuthMessage): Promise<void> {
			const cwd = options.getCwd();
			await oauth.handle(msg, {
				cwd,
				agentDir: options.agentDir,
				resolveServer: (name, scope) =>
					listServers(cwd).servers.find((server) => server.name === name && server.scope === scope)?.url,
				reload: async (capturedCwd) => {
					await projects()?.reload(capturedCwd, "global");
					if (!options.isDisposed()) broadcastMcpServers(capturedCwd);
				},
				send: (message) => emit(message),
			});
		},

		async installSkill(name: string, scope: "global" | "project", content: string): Promise<void> {
			const cleanName = name.trim();
			if (!cleanName || !/^[a-zA-Z0-9_-]+$/.test(cleanName)) {
				notice(
					"error",
					"技能名称非法，仅允许包含英文字母、数字、下划线及中划线",
					"Invalid skill name: only letters, numbers, underscores and hyphens are allowed",
				);
				return;
			}
			const targetDir = join(skillBaseDir(scope), cleanName);
			try {
				mkdirSync(targetDir, { recursive: true });
				writeFileSync(join(targetDir, "SKILL.md"), `${content.trim()}\n`, "utf8");
				await options.reloadSession();
				notice(
					"info",
					`技能「${cleanName}」已成功安装至${scope === "global" ? "全局" : "当前项目"}`,
					`Skill "${cleanName}" installed successfully to ${scope === "global" ? "global" : "project"}`,
				);
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				notice("error", `安装技能失败：${message}`, `Failed to install skill: ${message}`);
			}
		},

		async uninstallSkill(name: string, scope: "global" | "project"): Promise<void> {
			const cleanName = name.trim();
			const baseDir = skillBaseDir(scope);
			const targetDir = join(baseDir, cleanName);
			const singleFile = join(baseDir, `${cleanName}.md`);
			try {
				let deleted = false;
				if (existsSync(targetDir)) {
					rmSync(targetDir, { recursive: true, force: true });
					deleted = true;
				}
				if (existsSync(singleFile)) {
					rmSync(singleFile, { force: true });
					deleted = true;
				}
				if (!deleted) {
					notice("warning", `未找到技能「${cleanName}」的安装文件`, `Skill "${cleanName}" installation file not found`);
					return;
				}
				await options.reloadSession();
				notice(
					"info",
					`技能「${cleanName}」已从${scope === "global" ? "全局" : "当前项目"}卸载`,
					`Skill "${cleanName}" uninstalled from ${scope === "global" ? "global" : "project"}`,
				);
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				notice("error", `卸载技能失败：${message}`, `Failed to uninstall skill: ${message}`);
			}
		},

		async fetchMcpMarket(source?: string, query?: string, page?: number, refresh?: boolean): Promise<void> {
			const res = await fetchRemoteMcpMarket({ source, query, page, refresh, dataDir: options.dataDir });
			emit({
				type: "mcp_market_result",
				ok: res.ok,
				servers: res.servers,
				source: res.source,
				total: res.total,
				error: res.error,
			});
		},

		async fetchSkillMarket(repo?: string, refresh?: boolean): Promise<void> {
			const res = await fetchRemoteSkillMarket({ repo, refresh, dataDir: options.dataDir });
			emit({ type: "skill_market_result", ok: res.ok, skills: res.skills, repo: res.repo, error: res.error });
		},

		async fetchSkillContent(repo: string, skillId: string): Promise<void> {

			if (repo === "local" || !repo) {
				const diskSkills = discoverDiskSkills({ cwd: options.getCwd(), agentDir: options.agentDir });
				const matched = diskSkills.find((s) => s.name.toLowerCase() === skillId.toLowerCase());
				if (matched) {
					emit({
						type: "skill_content_result",
						ok: true,
						skillId,
						content: readSkillInstruction(matched.filePath),
					});
					return;
				}
			}
			const res = await fetchRemoteSkillContent({ repo, skillId, dataDir: options.dataDir });
			emit({
				type: "skill_content_result",
				ok: res.ok,
				skillId: res.skillId,
				content: res.content,
				error: res.error,
			});
		},

		async enableInstalledPlugin(pluginId: string): Promise<boolean> {
			const next = enablePluginAfterInstall(options.getDisabledPlugins(), pluginId);
			if (!next) return false;
			await options.setDisabledPlugins(next);
			return true;
		},

		checkPluginUpdates: (manual = false, id?: string) => updater.checkPluginUpdates(manual, id),

		checkUpdate: () => updater.checkUpdate(),

		checkUpdatesAll: (force = false) => updater.checkUpdatesAll(force),
	};
}

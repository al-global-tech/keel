import { makeMemoryTool } from "./memory/tools.js";
import type { ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { BackgroundToolPort } from "./core/runtime/contracts/background.js";
import type { ServerLang } from "./i18n.js";
import { createAskQuestionTool, type AskUserPort } from "./core/runtime/adapters/tools/ask-question.js";
import { makeAgentBotTool } from "./device-center/bot-creation-tool.js";
import { makeBgTaskTool } from "./core/runtime/adapters/tools/bg-task.js";
import { makeBrowserPageTool, type PageCallRequest, type PageCallResult } from "./browser-page-tool.js";
import { makeBrowserScriptTool } from "./browser-script-tool.js";
import { makeBrowserDesignTool } from "./browser-design-tool.js";
import { makeLspTool } from "./lsp-tool.js";
import { makePatchTool } from "./patch-tool.js";
import { makePresentFilesTool } from "./present-files-tool.js";
import { makeScheduleTool } from "./schedule-agent-tool.js";
import { makeSkillTool, type SkillCatalogEntry } from "./skill-tool.js";
import type { SchedulerStore } from "./scheduler-tasks.js";
import { makeClaimFilesTool } from "./claim-files-tool.js";
import type { ClaimStore } from "./claim-store.js";
import { makeCanvasTool } from "./canvas/canvas-agent-tool.js";
import { makePersistentTerminalTools, type PersistentTerminalToolsOptions, type TerminalManager } from "./terminals.js";
import { makeWorktreeTool } from "./worktree-tool.js";
import { makeSandboxTool, type SandboxToolHost } from "./sandbox-tool.js";
import { makeMcpManageTool, type McpManageToolHost } from "./mcp-agent-tool.js";
import { makeEnginePluginTool } from "./engine-plugin-tool.js";
import { makePhoneTool } from "./phone-tool.js";
import { makeSubagentTool, type SubagentToolHost } from "./subagents.js";
import type { PhoneCallFn } from "./core/runtime/contracts/phone.js";
import { makeObsRecallTool } from "./obs-recall-tool.js";
import { workspaceScopeForCwd, type MemoryService } from "./memory/index.js";

export interface KeelHostToolsOptions {
	cwd: string;
	ownerId: string;
	conversationId?: string;
	getLang: () => ServerLang;
	pageCall: (req: PageCallRequest, signal: { aborted?: boolean }, conversationId?: string) => Promise<PageCallResult>;
	background?: () => BackgroundToolPort | undefined;
	askUser?: AskUserPort;
	terminals?: TerminalManager;
	terminalOptions?: PersistentTerminalToolsOptions;

	schedule?: { store: () => SchedulerStore | undefined; engine?: () => string | undefined };

	skills?: () => SkillCatalogEntry[];

	claimFiles?: { store: () => ClaimStore | undefined; title?: (conversationId?: string) => string };

	obsRecall?: { sessionsDir: string; sessionFile?: () => string | undefined };

	canvas?: { dataDir: string };

	memory?: { service: MemoryService };

	worktree?: { getCwd: () => string; setCwd: (path: string) => Promise<void>; onChanged?: () => Promise<void> };

	sandbox?: SandboxToolHost;

	mcpManage?: McpManageToolHost;

	phoneCall?: PhoneCallFn;

	enginePlugin?: { dataDir: () => string; executablePath?: () => string | undefined };

	subagents?: SubagentToolHost;
}

export function buildKeelHostTools(options: KeelHostToolsOptions): ToolDefinition[] {
	const pageClient = {
		lang: options.getLang,
		pageCall: (req: PageCallRequest, signal: { aborted?: boolean }, convId?: string) =>
			options.pageCall(req, signal, convId ?? options.conversationId),
	};
	return [
		...(options.askUser
			? [createAskQuestionTool({ waiter: options.askUser, conversationId: options.conversationId })]
			: []),
		...(options.terminals
			? makePersistentTerminalTools(options.terminals, options.cwd, options.getLang, options.terminalOptions)
			: []),
		makeBrowserPageTool(pageClient, options.conversationId),
		makeBrowserScriptTool(pageClient, options.conversationId),
		makeBrowserDesignTool(pageClient, options.conversationId),
		...(options.obsRecall ? [makeObsRecallTool(options.obsRecall)] : []),
		makePresentFilesTool(options.cwd, { getLang: options.getLang }),
		...(options.skills ? [makeSkillTool({ listSkills: options.skills }, options.getLang)] : []),
		makeLspTool({ cwd: options.cwd, ownerId: options.ownerId, lang: options.getLang }),
		makePatchTool({ cwd: options.cwd, ownerId: options.ownerId, lang: options.getLang }),
		makeAgentBotTool(),

		...(options.subagents
			? [
					makeSubagentTool(options.subagents, options.getLang, () => options.conversationId, {
						hostBridge: true,
					}),
				]
			: []),
		makeBgTaskTool({
			background: options.background ?? (() => undefined),
			conversation: () => options.conversationId,
		}),
		...(options.claimFiles
			? [
					makeClaimFilesTool(
						{
							cwd: () => options.cwd,
							self: () => ({
								convId: options.conversationId ?? "",
								title: options.claimFiles?.title?.(options.conversationId) ?? "",
							}),
							store: options.claimFiles.store,
						},
						options.getLang,
					),
				]
			: []),
		...(options.canvas
			? [makeCanvasTool({ dataDir: options.canvas.dataDir, getCwd: () => options.cwd }, options.getLang)]
			: []),
		...(options.memory
			? [
					(() => {
						const wsScope = workspaceScopeForCwd(options.cwd);
						return makeMemoryTool(options.memory!.service, {
							defaultScope: wsScope,
							defaultScopes: [wsScope, "global"],
							caller: {
								kind: "agent",
								id: options.conversationId ?? options.ownerId,
								allowedScopes: ["global", wsScope],
							},
						});
					})(),
				]
			: []),

		...(options.worktree
			? [
					makeWorktreeTool(
						{
							getCwd: options.worktree.getCwd,
							setCwd: options.worktree.setCwd,
							...(options.worktree.onChanged ? { onWorktreeChanged: options.worktree.onChanged } : {}),
						},
						options.getLang,
					),
				]
			: []),
		...(options.sandbox ? [makeSandboxTool(options.sandbox, options.getLang)] : []),

		...(options.mcpManage ? [makeMcpManageTool(options.mcpManage, options.getLang)] : []),

		...(options.enginePlugin ? [makeEnginePluginTool(options.enginePlugin, options.getLang)] : []),
		...(options.phoneCall ? [makePhoneTool({ phoneCall: options.phoneCall }, options.conversationId)] : []),

		...(options.schedule
			? [
					makeScheduleTool(
						{
							store: options.schedule.store,
							cwd: () => options.cwd,
							activeConversationId: () => options.conversationId ?? "",
							executionSource: () => ({
								cwd: options.cwd,
								conversationId: options.conversationId ?? "",
								sessionFile: "",
							}),

							engine: () => options.schedule?.engine?.(),
							delivery: "conversation",
							resumable: false,
						},
						undefined,
						options.getLang,
					),
				]
			: []),
	];
}

export function bridgeToolContext(cwd: string): ExtensionToolContext {
	return { cwd } as unknown as ExtensionToolContext;
}

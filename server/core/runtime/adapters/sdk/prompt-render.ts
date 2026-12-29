import type { InlineExtension, ToolInfo } from "@earendil-works/pi-coding-agent";
import type { PromptRenderBinding } from "../../contracts/prompt-render.js";
import { ALL_AGENT_TOOL_ENTRIES } from "../../../../../shared/tool-catalog.js";
import { isRemoteWorkspaceUri, restoreWorkspaceUriFromSessionDir } from "../../remote-workspace.js";

export function createPromptRenderExtension(binding: PromptRenderBinding): InlineExtension {
	return {
		name: "keel-prompt-render",
		hidden: true,
		factory: (pi) => {
			pi.on("before_agent_start", (_event, ctx) => {
				const inventory = pi.getAllTools();
				const botId = typeof binding.botId === "function" ? binding.botId() : binding.botId;
				const agentProfile = typeof binding.agentProfile === "function" ? binding.agentProfile() : binding.agentProfile;

				const tools = binding.catalog({
					session: ctx.sessionManager,
					all: inventoryOf(inventory),
					active: pi.getActiveTools(),
					deferred: deferredToolNames(inventory),
					settings: binding.settings(),
					...(Array.isArray(agentProfile?.tools) ? { allowed: agentProfile.tools } : {}),
				});
				const isBot = Boolean(botId) || binding.clientId.startsWith("device-task-");
				const isRemote = isRemoteWorkspaceUri(restoreWorkspaceUriFromSessionDir(ctx.cwd));
				if (!tools && !isBot && !isRemote && !agentProfile) return undefined;
				const rendered = binding.port.render({
					cwd: ctx.cwd,
					clientId: binding.clientId,
					conversationId: binding.conversationId,
					...(botId ? { botId } : {}),
					...(agentProfile ? { agentProfile } : {}),
					...(tools ? { tools } : {}),
				});
				return typeof rendered === "string" && rendered.trim() !== "" ? { systemPrompt: rendered } : undefined;
			});
		},
	};
}

function inventoryOf(inventory: readonly ToolInfo[]): string[] {
	const names: string[] = [];
	const seen = new Set<string>();
	for (const entry of ALL_AGENT_TOOL_ENTRIES) {
		if (seen.has(entry.name)) continue;
		seen.add(entry.name);
		names.push(entry.name);
	}
	for (const tool of inventory) {
		const name = typeof tool?.name === "string" ? tool.name : "";
		if (!name || seen.has(name)) continue;
		seen.add(name);
		names.push(name);
	}
	return names;
}

function deferredToolNames(inventory: readonly ToolInfo[]): string[] {
	const names: string[] = [];
	for (const tool of inventory) {
		const namespace = (tool as { namespace?: { name?: unknown } }).namespace?.name;
		if (typeof namespace !== "string" || !namespace.startsWith("mcp__")) continue;
		if ((tool.exposure ?? "codemode") !== "deferred") continue;
		names.push(tool.name);
	}
	return names;
}

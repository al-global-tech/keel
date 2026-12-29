export const CANVAS_TOOL_NAME = "canvas";
export const TERMINAL_TOOL_NAME = "terminal";
export const TERMINAL_TOOL_NAMES = [TERMINAL_TOOL_NAME] as const;
export const LEGACY_TERMINAL_TOOL_NAMES = [
	"terminal_create",
	"terminal_list",
	"terminal_close",
	"terminal_input",
	"terminal_key",
	"terminal_read",
	"terminal_wait",
] as const;

export const CONVERSATION_TOOL_NAME = "conversation";
export const COMMUNICATE_TOOL_NAME = "communicate";

export const LEGACY_SUBAGENT_TOOL_NAMES = [
	"subagent",
	"subagent_spawn",
	"subagent_get_result",
	"subagent_steer",
	"subagent_list",
	"subagent_stop",
	"subagent_wait_all",
	"subagent_templates",
	"subagent_handoff",
] as const;

export const ASK_USER_QUESTION_TOOL_NAME = "ask_user_question";
export const BROWSER_PAGE_TOOL_NAME = "browser_page";
export const BROWSER_SCRIPT_TOOL_NAME = "browser_script";
export const BROWSER_DESIGN_TOOL_NAME = "browser_design";
export const PHONE_TOOL_NAME = "phone";
export const CONVERSATION_READ_TOOL_NAME = CONVERSATION_TOOL_NAME;
export const SKILL_TOOL_NAME = "skill";
export const SCHEDULE_TOOL_NAME = "schedule";
export const BG_TASK_TOOL_NAME = "bg_task";
export const LEGACY_SCHEDULE_TOOL_NAMES = ["schedule_task", "schedule_list", "schedule_cancel"] as const;
export const EVAL_TOOL_NAME = "eval";
export const PRESENT_FILES_TOOL_NAME = "present_files";
export const CLAIM_FILES_TOOL_NAME = "claim_files";
export const PLAN_UPDATE_TOOL_NAME = "plan_update";
export const COMPACT_CONTEXT_TOOL_NAME = "compact_context";

export const OBS_RECALL_TOOL_NAME = "obs_recall";
export const PATCH_TOOL_NAME = "patch";
export const LSP_TOOL_NAME = "lsp";
export const MCP_MANAGE_TOOL_NAME = "mcp_manage";

export const ENGINE_PLUGIN_TOOL_NAME = "engine_plugin";
export const SANDBOX_TOOL_NAME = "sandbox";
export const WORKTREE_TOOL_NAME = "worktree";
export const DEVICE_COLLAB_TOOL_NAME = "device_collab";

export const MEMORY_TOOL_NAME = "memory";
export const DECIDE_TOOL_NAME = "decide";

export const BOT_MEMORY_TOOL_NAME = MEMORY_TOOL_NAME;

export const AGENT_BOT_TOOL_NAME = "agent_bot";
export const CODEMODE_TOOL_NAME = "codemode";
export const TOOL_SEARCH_TOOL_NAME = "tool_search";
export const LOAD_TOOLS_TOOL_NAME = "load_tools";
export const LAZY_CORE_TOOL_NAMES = ["bash", "read", "edit", "write"] as const;

export const TOOL_NAME_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
export const TOOL_NAME_MAX_LENGTH = 128;
export const TOOL_LIST_MAX_ENTRIES = 256;

export function isValidToolName(name: string): boolean {
	if (!name || name.length > TOOL_NAME_MAX_LENGTH) return false;
	return TOOL_NAME_PATTERN.test(name);
}

export function foldLegacyToolName(name: string): string {
	if ((LEGACY_TERMINAL_TOOL_NAMES as readonly string[]).includes(name)) return TERMINAL_TOOL_NAME;
	if ((LEGACY_SUBAGENT_TOOL_NAMES as readonly string[]).includes(name)) return CONVERSATION_TOOL_NAME;
	if (name === "conversation_read") return CONVERSATION_TOOL_NAME;
	if ((LEGACY_SCHEDULE_TOOL_NAMES as readonly string[]).includes(name)) return SCHEDULE_TOOL_NAME;
	return name;
}

export function isNeverLazyTool(name: string, core: readonly string[] = LAZY_CORE_TOOL_NAMES): boolean {
	return name === LOAD_TOOLS_TOOL_NAME || core.includes(name);
}

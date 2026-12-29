export const BUILTIN_TOOL_DESCRIPTIONS = {
	read: "Read UTF-8 text content of a file.",
	write: "Create or overwrite a UTF-8 file.",
	edit: "Replace an exact substring in a file.",
	ls: "List directory entries.",
	grep: "Search file contents by regex or substring.",
	find: "Find files by glob pattern or substring.",
	bash: "Execute a shell command in the workspace.",
	tool_search: "Search deferred tools by keyword and activate matching tools for subsequent turns.",
	codemode:
		"Execute an async JavaScript script in a QuickJS WASM sandbox with access to `tools.<name>(args)` for batching and filtering tool calls.",
	spawn_subagent:
		"Delegate a focused subtask to an isolated subagent. Returns its final summary; with background:true it returns the subagent id immediately and reports completion through the host.",
	cancel_subagent: "Cancel a running subagent by its session id (from spawn_subagent).",
	ask_user_question: "Ask the user one or more structured questions and wait for their answers.",
} as const;

export type BuiltinToolName = keyof typeof BUILTIN_TOOL_DESCRIPTIONS;

export const BUILTIN_TOOL_SUMMARY: readonly { readonly name: BuiltinToolName; readonly description: string }[] = (
	Object.keys(BUILTIN_TOOL_DESCRIPTIONS) as BuiltinToolName[]
).map((name) => ({ name, description: BUILTIN_TOOL_DESCRIPTIONS[name] }));

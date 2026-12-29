import { Type } from "typebox";
import { DEFAULT_BASH_TIMEOUT_SEC } from "./bash-timeout.js";

export const BASH_DESCRIPTION = "Run shell command. Do not pipe to head/tail/more/less; use head/tail params instead.";

export const BASH_PROMPT_SNIPPET = "run shell commands";

export const BASH_PROMPT_GUIDELINES = [
	"Set background=true for long-lived services (dev servers, watchers) instead of raising timeout: the call returns a job id plus the log path, and the process stays listed under Background tasks until stopped",
	"Use waitMs (e.g. 10000) to auto-background a command if it does not finish in time; pass notificationTimeoutSec for a progress update",
	"For interactive commands (REPLs, y/n prompts) set persist=true and drive them with terminal(action='input'/'key')",
	"Use the dedicated worktree tool instead of running 'git worktree' in bash to prevent unsynchronized workspace state",
	`timeout defaults to ${DEFAULT_BASH_TIMEOUT_SEC}s: pass a larger value for long builds instead of retrying a killed command`,
];

export const BASH_PARAMETERS = Type.Object({
	command: Type.String(),
	timeout: Type.Optional(
		Type.Number({
			description: `Seconds, default ${DEFAULT_BASH_TIMEOUT_SEC}; background jobs default to 0 (no limit)`,
		}),
	),
	persist: Type.Optional(
		Type.Boolean({
			description: "Retain shell state (cd/venv/ssh) in ai-bash terminal",
		}),
	),
	background: Type.Optional(
		Type.Boolean({
			description: "Detached: call returns a job id, process keeps running",
		}),
	),
	waitMs: Type.Optional(Type.Integer()),
	notificationTimeoutSec: Type.Optional(Type.Integer()),
	head: Type.Optional(Type.Integer()),
	tail: Type.Optional(Type.Integer()),
});

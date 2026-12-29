import { DELEGATION_SYSTEM_PROMPT } from "./delegate-mode.js";
import { buildPlanModePrompt } from "./plan-mode.js";
import { buildRemoteWorkspacePersona } from "./remote-ssh-service.js";

export interface SandboxConstraint {
	name: string;
	path: string;
	sourcePath?: string;
}

export interface PlatformConstraintInput {

	sandbox?: SandboxConstraint;

	remoteCwd?: string;
	planMode?: boolean;
	delegateMode?: boolean;

	planPrompt?: { mode: "append" | "replace"; custom: string };
}

function sandboxText(sandbox: SandboxConstraint): string {
	return (
		`[Sandbox Isolation Mode] You are operating inside an isolated sandbox workspace "${sandbox.name}" at "${sandbox.path}".` +
		(sandbox.sourcePath
			? ` This sandbox is an isolated copy of "${sandbox.sourcePath}". NEVER read from or modify "${sandbox.sourcePath}" directly; make all changes exclusively within the current sandbox directory "${sandbox.path}".`
			: ` Keep all file operations strictly inside "${sandbox.path}".`) +
		" Only restricted local file editing is supported. Shell commands, scripts, terminals, evaluation, and unknown tools are unavailable without an OS isolation backend."
	);
}

export function buildPlatformConstraints(input: PlatformConstraintInput): string[] {
	const out: string[] = [];
	if (input.sandbox) out.push(sandboxText(input.sandbox));
	if (input.remoteCwd) out.push(buildRemoteWorkspacePersona(input.remoteCwd));
	if (input.planMode) {
		const plan = input.planPrompt ?? { mode: "append" as const, custom: "" };
		out.push(buildPlanModePrompt(plan.mode, plan.custom));
	} else if (input.delegateMode) {
		out.push(DELEGATION_SYSTEM_PROMPT);
	}
	return out;
}

export function appendConstraints(text: string, constraints: readonly string[]): string {
	const parts = constraints.map((c) => c.trim()).filter(Boolean);
	if (parts.length === 0) return text;
	return `${text.trimEnd()}\n\n${parts.join("\n\n")}`;
}

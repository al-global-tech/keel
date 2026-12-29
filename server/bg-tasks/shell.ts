import { existsSync } from "node:fs";
import { resolveWindowsBash } from "../windows-bash.js";

const BASH_LIKE_SHELL = /(?:^|[\\/])(?:bash|sh|zsh|dash)(?:\.exe)?$/i;

function fallbackShell(): string {
	return process.platform === "win32" ? (process.env.ComSpec ?? "cmd.exe") : existsSync("/bin/sh") ? "/bin/sh" : "sh";
}

export function pickBashShell(): string | null {
	if (process.platform !== "win32") return existsSync("/bin/bash") ? "/bin/bash" : fallbackShell();
	return resolveWindowsBash();
}

export function pickJobShell(): string {
	return pickBashShell() ?? fallbackShell();
}

export function bootCommand(command: string, shell = pickJobShell()): { file: string; args: string[] } {
	if (process.platform !== "win32" || BASH_LIKE_SHELL.test(shell)) return { file: shell, args: ["-c", command] };
	return { file: shell, args: ["/d", "/s", "/c", command] };
}

export function resolveToolShell(command: string): { file: string; args: string[] } | null {
	const shell = pickBashShell();
	return shell ? bootCommand(command, shell) : null;
}

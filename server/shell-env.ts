import { randomUUID } from "node:crypto";
import { posix, win32 } from "node:path";
import { runProcess } from "./run-process.js";

const DEFAULT_TIMEOUT_MS = 1500;
const MAX_PATH_CHARS = 64 * 1024;
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

export const DEFAULT_CAPTURE_TIMEOUT_MS = DEFAULT_TIMEOUT_MS;

export interface ShellEnvOptions {
	platform?: NodeJS.Platform;
	env?: NodeJS.ProcessEnv;
	timeoutMs?: number;
}

interface CaptureSpec {
	command: string;
	args: string[];
}

function newMarker(): string {
	return randomUUID().replace(/-/g, "").slice(0, 12);
}

export function captureCommands(marker: string, options: ShellEnvOptions = {}): CaptureSpec[] {
	const platform = options.platform ?? process.platform;
	const env = options.env ?? process.env;
	if (platform === "win32") {

		const expression = `'${marker}' + $env:PATH + '${marker}'`;
		const specs: CaptureSpec[] = [
			{ command: "pwsh", args: ["-NoLogo", "-NonInteractive", "-Command", expression] },
			{ command: "powershell", args: ["-NoLogo", "-NonInteractive", "-Command", expression] },
		];
		if (env.KEEL_SHELL)
			specs.push({ command: env.KEEL_SHELL, args: ["-ilc", `printf '${marker}%s${marker}' "$PATH"`] });
		return specs;
	}
	const shell = env.SHELL || "/bin/bash";
	return [{ command: shell, args: ["-ilc", `printf '${marker}%s${marker}' "$PATH"`] }];
}

export function parseCapturedPath(stdout: string, marker: string, platform: NodeJS.Platform): string | null {
	const cleaned = String(stdout ?? "").replace(ANSI, "");
	const marks: number[] = [];
	for (let at = cleaned.indexOf(marker); at >= 0; at = cleaned.indexOf(marker, at + marker.length)) marks.push(at);
	if (marks.length < 2) return null;
	const start = marks[marks.length - 2] + marker.length;
	const value = cleaned.slice(start, marks[marks.length - 1]).trim();
	if (!value || value.length > MAX_PATH_CHARS || /[\r\n]/.test(value)) return null;
	const separator = platform === "win32" ? /[;]/ : /:/;
	if (!separator.test(value)) return null;
	return value;
}

export function isAbsolutePathEntry(entry: string, platform: NodeJS.Platform): boolean {
	if (!entry) return false;
	if (platform === "win32") return /^[A-Za-z]:[\\/]/.test(entry) || entry.startsWith("\\\\") || entry.startsWith("//");
	return entry.startsWith("/") || entry.startsWith("~");
}

export function mergeShellPath(
	captured: string,
	current: string,
	platform: NodeJS.Platform = process.platform,
): string {
	const windows = platform === "win32";

	const delimiter = (windows ? win32 : posix).delimiter;
	const key = (entry: string) => (windows ? entry.replace(/[\\/]+$/, "").toLowerCase() : entry.replace(/\/+$/, ""));
	const seen = new Set<string>();
	const out: string[] = [];
	const push = (entry: string, requireAbsolute: boolean) => {
		const trimmed = entry.trim();
		if (!trimmed) return;
		if (requireAbsolute && !isAbsolutePathEntry(trimmed, platform)) return;
		const normalized = key(trimmed);
		if (seen.has(normalized)) return;
		seen.add(normalized);
		out.push(trimmed);
	};
	for (const entry of captured.split(delimiter)) push(entry, true);
	for (const entry of String(current ?? "").split(delimiter)) push(entry, false);
	return out.join(delimiter);
}

async function runCapture(spec: CaptureSpec, timeoutMs: number, env: NodeJS.ProcessEnv): Promise<string | null> {
	const result = await runProcess({
		cmd: spec.command,
		args: spec.args,

		inheritEnv: env,
		keepColor: true,
		timeoutMs: Math.max(200, timeoutMs),
		maxBytes: MAX_PATH_CHARS * 2,
	});
	if (result.spawnError || result.timedOut || result.aborted) return null;
	return result.stdout;
}

export async function captureShellPath(options: ShellEnvOptions = {}): Promise<string | null> {
	const platform = options.platform ?? process.platform;
	const env = options.env ?? process.env;
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const marker = newMarker();
	const specs = captureCommands(marker, { platform, env });

	const deadline = Date.now() + Math.max(200, timeoutMs);
	for (const spec of specs) {
		const remaining = deadline - Date.now();
		if (remaining < 150) break;
		const stdout = await runCapture(spec, remaining, env);
		if (stdout === null) continue;
		const parsed = parseCapturedPath(stdout, marker, platform);
		if (parsed) return parsed;
	}
	return null;
}

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { launchSpawnOptions, resolveCommandLaunch } from "../shared/command-spawn.js";

export function globalPackageManifestPath(globalRoot: string): string {
	return join(globalRoot, "package.json");
}

export function parsePackageVersion(raw: string | null): string | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as { name?: unknown; version?: unknown };
		if (parsed?.name !== "keel-agent" && parsed?.name !== "keel" && parsed?.name !== "pi-web-ui") return null;
		return typeof parsed.version === "string" && parsed.version.trim() ? parsed.version.trim() : null;
	} catch {
		return null;
	}
}

export function readGlobalPackageVersion(globalRoot: string): string | null {
	try {
		return parsePackageVersion(readFileSync(globalPackageManifestPath(globalRoot), "utf8"));
	} catch {
		return null;
	}
}

import { compareVersions } from "../shared/version-compare.js";

export { compareVersions };

export type UpgradePlan =
	| { kind: "unknown"; reason: "no-current" | "no-latest" }
	| { kind: "up-to-date"; current: string }
	| { kind: "upgrade"; current: string; latest: string; command: string };

export function planUpgrade(input: { current: string | null; latest: string | null }): UpgradePlan {
	if (!input.current) return { kind: "unknown", reason: "no-current" };
	if (!input.latest) return { kind: "unknown", reason: "no-latest" };
	if (compareVersions(input.latest, input.current) <= 0) return { kind: "up-to-date", current: input.current };
	return {
		kind: "upgrade",
		current: input.current,
		latest: input.latest,
		command: "npm i -g keel-agent@latest",
	};
}

export function isLegacyGlobalBinConflict(output: string): boolean {
	if (!/\bEEXIST\b/.test(output)) return false;
	return /(?:^|[\\/ ])(?:pi-web-ui|piwebui|pwu)(?:\.cmd|\.ps1)?(?:\s|$)/m.test(output);
}

export const DEFAULT_REGISTRY_LATEST_URL = "https://registry.npmjs.org/keel-agent/latest";

export async function fetchLatestVersion(options: {
	url?: string;
	timeoutMs?: number;
	fetchImpl?: typeof fetch;
}): Promise<string | null> {
	const impl = options.fetchImpl ?? fetch;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 5000);
	try {
		const response = await impl(options.url ?? DEFAULT_REGISTRY_LATEST_URL, { signal: controller.signal });
		if (!response.ok) return null;
		const body = (await response.json()) as { version?: unknown };
		return typeof body?.version === "string" && body.version.trim() ? body.version.trim() : null;
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

export function resolveLaunch(
	command: string,
	args: readonly string[],
	env?: NodeJS.ProcessEnv,
): { file: string; args: string[]; options: ReturnType<typeof launchSpawnOptions> } {
	try {
		const launch = resolveCommandLaunch(command, args, { env });
		return { file: launch.file, args: launch.args, options: launchSpawnOptions(launch) };
	} catch {
		return { file: command, args: [...args], options: {} };
	}
}

export interface CommandRunResult {
	code: number;
	stdout: string;
	stderr: string;
	timedOut: boolean;
}

export function runCommand(
	command: string,
	args: readonly string[],
	options: { timeoutMs?: number; spawnImpl?: typeof spawn; env?: NodeJS.ProcessEnv } = {},
): Promise<CommandRunResult> {
	const launch = resolveLaunch(command, args, options.env);
	const spawnImpl = options.spawnImpl ?? spawn;
	return new Promise<CommandRunResult>((resolvePromise) => {
		const child = spawnImpl(launch.file, launch.args, {
			stdio: ["ignore", "pipe", "pipe"],
			env: options.env ?? process.env,
			windowsHide: true,
			...launch.options,
		});
		let stdout = "";
		let stderr = "";
		let settled = false;
		let timedOut = false;
		const finish = (code: number): void => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolvePromise({ code, stdout, stderr, timedOut });
		};
		const timer = setTimeout(() => {
			timedOut = true;
			try {
				child.kill("SIGKILL");
			} catch {}
			finish(-1);
		}, options.timeoutMs ?? 180_000);
		child.stdout?.on("data", (chunk: Buffer) => {
			stdout = (stdout + chunk.toString("utf8")).slice(-8 * 1024);
		});
		child.stderr?.on("data", (chunk: Buffer) => {
			stderr = (stderr + chunk.toString("utf8")).slice(-8 * 1024);
		});
		child.on("error", (error: Error) => {
			stderr = `${stderr}\n${error.message}`;
			finish(-1);
		});
		child.on("close", (code: number | null) => finish(code ?? -1));
	});
}

export function nodeInstallLaunch(
	platform: NodeJS.Platform,
	options: { exists?: (path: string) => boolean; env?: NodeJS.ProcessEnv } = {},
): { command: string; args: string[] } | null {
	if (platform === "win32") {
		const env = options.env ?? process.env;
		const exists = options.exists ?? existsSync;
		const candidates = [
			join(env.LOCALAPPDATA ?? "", "Microsoft", "WindowsApps", "winget.exe"),
			join(env.ProgramFiles ?? "C:/Program Files", "WindowsApps", "winget.exe"),
		].filter((path) => path && exists(path));
		return {
			command: candidates[0] ?? "winget",
			args: ["install", "--id", "OpenJS.NodeJS.LTS", "-e", "--accept-package-agreements", "--accept-source-agreements"],
		};
	}
	if (platform === "darwin") return { command: "brew", args: ["install", "node@22"] };
	return null;
}

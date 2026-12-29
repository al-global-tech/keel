import { join, sep } from "node:path";

export type ServiceInstallState = "installed" | "absent" | "unknown";

export interface NodeRuntimeInfo {
	ok: boolean;
	path: string;
	version: string;
}

export function describeNodeRuntime(input: { execPath: string; nodeVersion: string }): NodeRuntimeInfo {
	const version = input.nodeVersion.trim().replace(/^v/i, "");
	const major = Number(version.split(".")[0] ?? "0");
	return { ok: Number.isFinite(major) && major >= 22, path: input.execPath, version };
}

export interface CommandGuide {
	kind: "winget" | "brew" | "apt" | "manual" | "npm";
	command: string;
	url: string;

	needsTerminal: boolean;
}

export function nodeInstallGuide(platform: NodeJS.Platform): CommandGuide {
	if (platform === "win32")
		return {
			kind: "winget",
			command: "winget install --id OpenJS.NodeJS.LTS -e",
			url: "https://nodejs.org/zh-cn/download",
			needsTerminal: true,
		};
	if (platform === "darwin")
		return {
			kind: "brew",
			command: "brew install node@22",
			url: "https://nodejs.org/zh-cn/download",
			needsTerminal: true,
		};
	return {
		kind: "apt",
		command: "sudo apt install -y nodejs npm",
		url: "https://nodejs.org/zh-cn/download",
		needsTerminal: true,
	};
}

export function npmGlobalInstallGuide(): CommandGuide {
	return {
		kind: "npm",
		command: "npm i -g keel-agent@latest",
		url: "https://www.npmjs.com/package/keel-agent",
		needsTerminal: true,
	};
}

export function parseNpmPrefix(stdout: string): string | null {
	const lines = stdout
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	const candidate = lines[lines.length - 1];
	return candidate ?? null;
}

export function globalKernelRoot(prefix: string, platform: NodeJS.Platform = process.platform): string {
	const clean = prefix.replace(/[/\\]+$/, "");
	return platform === "win32"
		? [clean, "node_modules", "keel-agent"].join(sep)
		: [clean, "lib", "node_modules", "keel-agent"].join(sep);
}

export function serviceArtifactPath(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
	if (platform === "win32") {
		const appData = env.APPDATA?.trim() || join(home, "AppData", "Roaming");
		return join(appData, "pi-web-ui", "pi-web-ui.ps1");
	}
	if (platform === "darwin") return join(home, "Library", "LaunchAgents", "com.xingshuyin.keel.plist");

	return "/etc/systemd/system/pi-web-ui.service";
}

export function readServiceInstallState(input: {
	platform: NodeJS.Platform;
	env: NodeJS.ProcessEnv;
	home: string;
	exists: (path: string) => boolean;
}): ServiceInstallState {
	const path = serviceArtifactPath(input.platform, input.env, input.home);
	if (input.exists(path)) return "installed";
	if (
		input.platform === "darwin" &&
		input.exists(join(input.home, "Library", "LaunchAgents", "com.xingshuyin.pi-web-ui.plist"))
	) {
		return "installed";
	}

	return input.platform === "linux" ? "unknown" : "absent";
}

export function envWithNodeOnPath(
	env: NodeJS.ProcessEnv,
	nodePath: string,
	platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
	const next: NodeJS.ProcessEnv = {};
	for (const [key, value] of Object.entries(env)) {
		if (platform === "win32" && key.toLowerCase() === "path") continue;
		next[key] = value;
	}
	const dir = nodePath.slice(0, Math.max(nodePath.lastIndexOf("/"), nodePath.lastIndexOf("\\")));
	const prepended = dir ? `${dir}${platform === "win32" ? ";" : ":"}${env.PATH ?? env.Path ?? ""}` : (env.PATH ?? "");
	next.PATH = prepended.replace(/;+$/, "");
	return next;
}

export function bundledBashPath(
	resourcesPath: string | undefined,
	platform: NodeJS.Platform,
	exists: (path: string) => boolean,
): string | undefined {
	if (platform !== "win32" || !resourcesPath) return undefined;
	const candidate = join(resourcesPath, "bash", "bash.exe");
	return exists(candidate) ? candidate : undefined;
}

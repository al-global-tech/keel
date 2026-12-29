import { statSync } from "node:fs";
import { join, posix, win32 } from "node:path";
import { installDirectories, type NativeCliDiscoveryOptions } from "../shared/native-cli-discovery.js";
import { DEFAULT_CAPTURE_TIMEOUT_MS, captureShellPath, mergeShellPath } from "./shell-env.js";

export type NodePathOptions = NativeCliDiscoveryOptions;

const WINDOWS_BINS = ["node.exe", "npm.cmd", "npm.exe", "npm.bat"];
const POSIX_BINS = ["node", "npm"];

function nodeBins(windows: boolean): string[] {
	return windows ? WINDOWS_BINS : POSIX_BINS;
}

export function hasNodeRuntime(directory: string, platform: NodeJS.Platform = process.platform): boolean {
	for (const name of nodeBins(platform === "win32")) {
		try {
			if (statSync(join(directory, name)).isFile()) return true;
		} catch {}
	}
	return false;
}

function normalizeEntry(entry: string, windows: boolean): string {
	const unquoted = entry.trim().replace(/^"(.*)"$/, "$1");
	const trimmed = unquoted.replace(/[\\/]+$/, "") || unquoted;
	return windows ? trimmed.toLowerCase() : trimmed;
}

function pathDelimiter(windows: boolean): string {
	return (windows ? win32 : posix).delimiter;
}

function pathKey(env: NodeJS.ProcessEnv, windows: boolean): string {
	if (!windows) return "PATH";
	return Object.keys(env).find((key) => key.toLowerCase() === "path") ?? "PATH";
}

export function resolveNodeDirs(options: NodePathOptions = {}): string[] {
	const platform = options.platform ?? process.platform;
	const windows = platform === "win32";
	const env = options.env ?? process.env;
	const delimiter = pathDelimiter(windows);
	const present = new Set(
		(env[pathKey(env, windows)] ?? "")
			.split(delimiter)
			.filter(Boolean)
			.map((entry) => normalizeEntry(entry, windows)),
	);
	const seen = new Set<string>();
	const found: string[] = [];
	for (const directory of installDirectories(options)) {
		if (!directory) continue;
		const key = normalizeEntry(directory, windows);
		if (!key || present.has(key) || seen.has(key)) continue;
		seen.add(key);
		if (hasNodeRuntime(directory, platform)) found.push(directory);
	}
	return found;
}

export function augmentNodePath(options: NodePathOptions = {}): string[] {
	const windows = (options.platform ?? process.platform) === "win32";
	const env = options.env ?? process.env;
	const added = resolveNodeDirs({ ...options, env });
	if (added.length === 0) return [];
	const delimiter = pathDelimiter(windows);
	const key = pathKey(env, windows);
	const current = env[key] ?? "";
	env[key] = [...added, ...(current ? [current] : [])].join(delimiter);
	return added;
}

function binOnPath(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
	const windows = platform === "win32";
	const delimiter = pathDelimiter(windows);
	const names = windows ? [`${name}.exe`, `${name}.cmd`, `${name}.bat`, name] : [name];
	for (const entry of (env[pathKey(env, windows)] ?? "").split(delimiter)) {
		const directory = entry.trim().replace(/^"(.*)"$/, "$1");
		if (!directory) continue;
		for (const file of names) {
			try {
				if (statSync(join(directory, file)).isFile()) return true;
			} catch {}
		}
	}
	return false;
}

export interface ShellPathResult {

	reason: "merged" | "skipped" | "failed";

	added: number;
	ms: number;

	timeoutMs: number;
}

const CAPTURE_TIMEOUT_MIN_MS = 200;
const CAPTURE_TIMEOUT_MAX_MS = 10_000;

export function resolveCaptureTimeoutMs(env: NodeJS.ProcessEnv = process.env, explicit?: number): number {
	const clamp = (value: number) =>
		Math.min(CAPTURE_TIMEOUT_MAX_MS, Math.max(CAPTURE_TIMEOUT_MIN_MS, Math.round(value)));
	if (typeof explicit === "number" && Number.isFinite(explicit) && explicit > 0) return clamp(explicit);
	const raw = (env.KEEL_PATH_CAPTURE_TIMEOUT_MS ?? "").trim();
	if (!raw) return DEFAULT_CAPTURE_TIMEOUT_MS;
	const parsed = Number(raw);
	if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_CAPTURE_TIMEOUT_MS;
	return clamp(parsed);
}

export async function augmentNodePathFromShell(
	options: NodePathOptions & { timeoutMs?: number } = {},
): Promise<ShellPathResult> {
	const startedAt = Date.now();
	const platform = options.platform ?? process.platform;
	const env = options.env ?? process.env;
	const timeoutMs = resolveCaptureTimeoutMs(env, options.timeoutMs);
	const switchValue = (env.KEEL_PATH_CAPTURE ?? "").trim().toLowerCase();
	if (["off", "0", "false", "no"].includes(switchValue)) return { reason: "skipped", added: 0, ms: 0, timeoutMs };
	if (binOnPath("npm", env, platform)) return { reason: "skipped", added: 0, ms: 0, timeoutMs };
	const captured = await captureShellPath({ platform, env, timeoutMs });
	if (!captured) return { reason: "failed", added: 0, ms: Date.now() - startedAt, timeoutMs };
	const key = pathKey(env, platform === "win32");
	const delimiter = pathDelimiter(platform === "win32");
	const before = new Set(
		(env[key] ?? "")
			.split(delimiter)
			.filter(Boolean)
			.map((entry) => normalizeEntry(entry, platform === "win32")),
	);
	const merged = mergeShellPath(captured, env[key] ?? "", platform);
	const added = merged
		.split(delimiter)
		.filter((entry) => !before.has(normalizeEntry(entry, platform === "win32"))).length;
	env[key] = merged;
	return { reason: "merged", added, ms: Date.now() - startedAt, timeoutMs };
}

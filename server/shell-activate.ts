import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { dirname, join, win32 } from "node:path";
import { resolveDataDir } from "./uploads.js";
import { runProcess } from "./run-process.js";

export type ShellName = "explorer" | "finder" | "xdg-open" | "file-manager";

export interface ShellLaunch {
	cmd: string;
	args: string[];
	shell: ShellName;

	target?: string;
}

export interface ShellLaunchResult {
	ok: boolean;

	reason?: string;
}

export function revealArgv(absPath: string, isDir: boolean, platform: NodeJS.Platform = process.platform): ShellLaunch {
	if (platform === "win32")
		return { cmd: "explorer.exe", args: isDir ? ["/n,", absPath] : ["/select,", absPath], shell: "explorer" };
	if (platform === "darwin") return { cmd: "open", args: isDir ? [absPath] : ["-R", absPath], shell: "finder" };
	return { cmd: "xdg-open", args: [isDir ? absPath : dirname(absPath)], shell: "xdg-open" };
}

export function openArgv(absPath: string, platform: NodeJS.Platform = process.platform): ShellLaunch {
	if (platform === "win32") return { cmd: "explorer.exe", args: [absPath], shell: "explorer" };
	if (platform === "darwin") return { cmd: "open", args: [absPath], shell: "finder" };
	return { cmd: "xdg-open", args: [absPath], shell: "xdg-open" };
}

const PATH_PLACEHOLDER = "{path}";

const CONFIG_FILE = "file-manager.json";

const KNOWN_FILE_MANAGERS: Record<string, (exe: string) => string> = {
	"dopusrt.exe": (exe) => win32.join(win32.dirname(exe), "dopus.exe"),
};

export interface FileManagerCommand {
	command: string;

	args: string[];
}

export function readFileManagerConfig(dataDir = resolveDataDir()): FileManagerCommand | null {
	try {
		const raw = JSON.parse(readFileSync(join(dataDir, CONFIG_FILE), "utf8")) as Partial<FileManagerCommand>;
		const command = typeof raw.command === "string" ? raw.command.trim() : "";
		if (!command) return null;
		const args = Array.isArray(raw.args) ? raw.args.filter((a): a is string => typeof a === "string") : [];
		return { command, args: args.length > 0 ? args : [PATH_PLACEHOLDER] };
	} catch {
		return null;
	}
}

export function writeFileManagerConfig(next: FileManagerCommand | null, dataDir = resolveDataDir()): void {
	const file = join(dataDir, CONFIG_FILE);
	if (!next) {
		rmSync(file, { force: true });
		return;
	}
	mkdirSync(dataDir, { recursive: true });
	writeFileSync(file, JSON.stringify({ command: next.command, args: next.args }, null, 2) + "\n");
}

export async function readRegistryDefault(key: string): Promise<string | null> {
	const reg = process.env.SystemRoot ? win32.join(process.env.SystemRoot, "System32", "reg.exe") : "reg.exe";
	const result = await runProcess({ cmd: reg, args: ["query", key, "/ve"], timeoutMs: 4000 });
	if (result.code !== 0) return null;

	const line = result.stdout.split(/\r?\n/).find((l) => /REG_(?:EXPAND_)?SZ\s/.test(l));
	return line ? (line.split(/REG_(?:EXPAND_)?SZ\s+/)[1] ?? "").trim() || null : null;
}

export async function detectFileManagerOpener(
	read: (key: string) => Promise<string | null> = readRegistryDefault,

	exists: (path: string) => boolean = existsSync,
): Promise<FileManagerCommand | null> {
	const verb = await read("HKCR\\Folder\\shell");
	if (!verb || /^none$/i.test(verb)) return null;
	const commandLine = await read(`HKCR\\Folder\\shell\\${verb}\\command`);
	if (!commandLine) return null;
	const exe = commandLine.match(/^(?:"([^"]+)"|(\S+))/);
	const path = exe?.[1] ?? exe?.[2] ?? "";
	const exeName = path.split(/[\\/]/).pop()?.toLowerCase() ?? "";
	const replacement = KNOWN_FILE_MANAGERS[exeName];
	if (!replacement) return null;
	const opener = replacement(path);
	return exists(opener) ? { command: opener, args: [PATH_PLACEHOLDER] } : null;
}

export interface RevealDeps {
	platform?: NodeJS.Platform;

	detect?: () => Promise<FileManagerCommand | null>;
	configured?: () => FileManagerCommand | null;
}

export async function revealLaunch(absPath: string, isDir: boolean, deps: RevealDeps = {}): Promise<ShellLaunch> {
	const platform = deps.platform ?? process.platform;
	if (platform !== "win32") return revealArgv(absPath, isDir, platform);
	let configured: FileManagerCommand | null = null;
	let opener: FileManagerCommand | null = null;
	try {
		configured = (deps.configured ?? readFileManagerConfig)();
		opener = configured ?? (await (deps.detect ?? detectFileManagerOpener)());
	} catch {
		opener = null;
	}
	if (!opener) return revealArgv(absPath, isDir, platform);

	const target = configured || isDir ? absPath : win32.dirname(absPath);
	return {
		cmd: opener.command,
		args: opener.args.map((arg) => arg.split(PATH_PLACEHOLDER).join(target)),
		shell: "file-manager",
		target,
	};
}

export interface LaunchOptions {

	timeoutMs?: number;

	spawnImpl?: (cmd: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
}

export async function launchShell(
	cmd: string,
	args: readonly string[],
	options: LaunchOptions = {},
): Promise<ShellLaunchResult> {
	const spawnImpl = options.spawnImpl ?? ((c: string, a: readonly string[], o: SpawnOptions) => spawn(c, [...a], o));
	let child: ChildProcess;
	try {
		child = spawnImpl(cmd, args, { detached: true, stdio: "ignore", windowsHide: false });
	} catch (e) {
		return { ok: false, reason: (e as Error).message };
	}
	try {
		child.unref();
	} catch {}
	return new Promise<ShellLaunchResult>((resolve) => {
		let settled = false;
		let timer: NodeJS.Timeout | undefined;
		const settle = (result: ShellLaunchResult) => {
			if (settled) return;
			settled = true;
			if (timer) clearTimeout(timer);
			resolve(result);
		};
		child.once("spawn", () => settle({ ok: true }));
		child.once("error", (e) => settle({ ok: false, reason: e.message }));
		timer = setTimeout(() => settle({ ok: true }), options.timeoutMs ?? 3000);

		timer.unref?.();
	});
}

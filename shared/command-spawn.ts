import { readFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { findNativeCliExecutable, type NativeCliDiscoveryOptions } from "./native-cli-discovery.js";

export interface CommandSpawnOptions extends NativeCliDiscoveryOptions {

	resolveExecutable?: (command: string, options: NativeCliDiscoveryOptions) => string | undefined;
}

const NPM_SHIM_NODE_TARGET =
	/^\s*(?:endLocal\s*&\s*goto\s+#_undefined_#\s+2>NUL\s*\|\|\s*title\s+%COMSPEC%\s*&)?\s*(?:set\s+PATHEXT=[^&\r\n]*&\s*)?(?:"%_prog%"|"%dp0%[\\/]node\.exe"|node(?:\.exe)?)\s+"%dp0%[\\/]([^"\r\n]+)"\s+%\*\s*$/im;
const NPM_SHIM_NATIVE_TARGET = /^\s*"%dp0%[\\/]([^"\r\n]+\.(?:exe|com))"\s+%\*\s*$/im;

export function readNpmShimTargets(shim: string): { nodeTarget?: string; nativeTarget?: string } {
	return { nodeTarget: NPM_SHIM_NODE_TARGET.exec(shim)?.[1], nativeTarget: NPM_SHIM_NATIVE_TARGET.exec(shim)?.[1] };
}

function windowsCommandInterpreter(options: CommandSpawnOptions): string {
	const env = options.env ?? process.env;
	const comspec = Object.entries(env).find(([key]) => key.toLowerCase() === "comspec")?.[1];
	return comspec || "cmd.exe";
}

function nodeBinary(options: CommandSpawnOptions): string {
	return options.nodeExecutable ?? process.execPath;
}

export interface CommandLaunch {
	file: string;
	args: string[];

	cmdLine: boolean;

	resolutionError?: string;
}

export function launchSpawnOptions(launch: CommandLaunch): { windowsVerbatimArguments?: true } {
	return launch.cmdLine ? { windowsVerbatimArguments: true } : {};
}

export function windowsCmdCommandLine(argv: readonly string[]): string {
	return `"${argv.map(quoteWindowsArgument).join(" ")}"`;
}

function quoteWindowsArgument(value: string): string {
	if (value === "") return '""';

	if (!/[\s"&|<>^()]/.test(value)) return value;
	let out = '"';
	let backslashes = 0;
	for (const char of value) {
		if (char === "\\") {
			backslashes += 1;
			continue;
		}
		if (char === '"') {

			out += "\\".repeat(backslashes * 2) + '""';
		} else {
			out += "\\".repeat(backslashes) + char;
		}
		backslashes = 0;
	}

	return `${out}${"\\".repeat(backslashes * 2)}"`;
}

export function planWindowsShimLaunch(
	file: string,
	shimText: string,
	args: readonly string[] = [],
	options: CommandSpawnOptions = {},
): CommandLaunch {
	if (extname(file).toLowerCase() === ".cmd") {
		const { nodeTarget, nativeTarget } = readNpmShimTargets(shimText);
		const target = nodeTarget ?? nativeTarget;
		if (target && !/[%\x00-\x1f"]/.test(target) && (!nodeTarget || /\.(?:[cm]?js)$/i.test(nodeTarget))) {
			const entry = resolve(dirname(file), target);
			if (!nodeTarget) return { file: entry, args: [...args], cmdLine: false };
			return { file: nodeBinary(options), args: [entry, ...args], cmdLine: false };
		}
	}
	return {
		file: windowsCommandInterpreter(options),
		args: ["/d", "/s", "/c", windowsCmdCommandLine([file, ...args])],
		cmdLine: true,
	};
}

export function resolveCommandLaunch(
	command: string,
	args: readonly string[] = [],
	options: CommandSpawnOptions = {},
): CommandLaunch {
	const platform = options.platform ?? process.platform;

	if (platform !== "win32") return { file: command, args: [...args], cmdLine: false };

	const discovery: NativeCliDiscoveryOptions = {
		platform,
		env: options.env,
		cwd: options.cwd,
		homeDir: options.homeDir,
		nodeExecutable: options.nodeExecutable,
		autoDetect: options.autoDetect ?? true,
	};
	const executable = (options.resolveExecutable ?? findNativeCliExecutable)(command, discovery);
	if (!executable) throw new Error(`未找到可执行文件「${command}」（已按 PATH/PATHEXT 与常见安装目录查找）`);
	const extension = extname(executable).toLowerCase();
	if (extension === ".exe" || extension === ".com") return { file: executable, args: [...args], cmdLine: false };
	if (extension === ".js" || extension === ".mjs" || extension === ".cjs")
		return { file: nodeBinary(options), args: [executable, ...args], cmdLine: false };
	if (extension === ".cmd" || extension === ".bat") {

		let shimText = "";
		try {
			shimText = readFileSync(executable, "utf8");
		} catch {}
		return planWindowsShimLaunch(executable, shimText, args, options);
	}
	throw new Error(
		`不支持的 Windows 可执行文件「${executable}」：只支持 .exe/.com/.cmd/.bat 与 node 能跑的 .js/.mjs/.cjs`,
	);
}

export function tryResolveCommand(
	command: string,
	args: readonly string[] = [],
	options: CommandSpawnOptions = {},
): CommandLaunch {
	try {
		return resolveCommandLaunch(command, args, options);
	} catch (err) {
		return {
			file: command,
			args: [...args],
			cmdLine: false,
			resolutionError: err instanceof Error ? err.message : String(err),
		};
	}
}

export function describeCommandLaunchFailure(
	command: string,
	detail: string,
	platform: NodeJS.Platform = process.platform,
): string {
	const head = `无法启动命令「${command}」：${detail}`;
	if (platform !== "win32") return `${head}；请确认该命令在 PATH 中（which ${command}）`;
	return (
		`${head}；Windows 上 npx / yarn / pnpm / uvx 这类命令其实是 .cmd 批处理 shim —— ` +
		`先在 cmd 里确认 where ${command} 有输出，或者把 command 改成 node 的绝对路径、` +
		`args 首项写该包的入口 js 绝对路径（如 command 用 "<node 安装目录>/node.exe"、` +
		`args 首项用 "<node 安装目录>/node_modules/npm/bin/npx-cli.js"）`
	);
}

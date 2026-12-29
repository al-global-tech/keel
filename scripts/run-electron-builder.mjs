#!/usr/bin/env node

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { withElectronMirror } from "./lib/electron-mirror.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function resolveElectronBuilderOutputDir(args, cwd = repoRoot) {
	let cliOutput = null;
	let configFile = null;
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg.startsWith("--config.directories.output=")) {
			cliOutput = arg.slice("--config.directories.output=".length);
		} else if (arg === "-c" || arg === "--config") {
			configFile = args[i + 1] ?? null;
			i++;
		} else if (arg.startsWith("--config=")) {
			configFile = arg.slice("--config=".length);
		}
	}
	if (cliOutput) {
		return resolve(cwd, cliOutput);
	}
	if (configFile) {
		const configPath = resolve(cwd, configFile);
		if (existsSync(configPath)) {
			try {
				const raw = readFileSync(configPath, "utf8");
				const match = raw.match(
					/^directories:\s*(?:\r?\n[ \t]+[^\r\n]*)*?\r?\n[ \t]+output:[ \t]*["']?([^"'\r\n#]+)["']?/m,
				);
				if (match?.[1]?.trim()) {
					return resolve(cwd, match[1].trim());
				}
			} catch {

			}
		}
	}
	return resolve(cwd, "release");
}

function ensureMediumIntegrityOnWindows(outputDir) {
	if (process.platform !== "win32") return;
	try {
		mkdirSync(outputDir, { recursive: true });
		const probe = spawnSync("icacls", [outputDir], { encoding: "utf8", windowsHide: true });
		const stdout = probe.stdout ?? "";
		if (!/Low Mandatory Level|S-1-16-4096/i.test(stdout)) return;
		console.log(`ℹ 检测到输出目录为 Low 完整性，正在提升为 Medium 完整性: ${outputDir}`);
		const res = spawnSync("icacls", [outputDir, "/setintegritylevel", "(OI)(CI)M", "/T", "/C", "/Q"], {
			encoding: "utf8",
			windowsHide: true,
		});
		if (res.status !== 0) {
			console.warn(`⚠ 自动提升输出目录完整性失败 (exit=${res.status}): ${(res.stderr || res.stdout || "").trim()}`);
		}
	} catch (err) {
		console.warn(`⚠ 检查/提升输出目录完整性时出错: ${err instanceof Error ? err.message : String(err)}`);
	}
}

const builderArgs = process.argv.slice(2);
ensureMediumIntegrityOnWindows(resolveElectronBuilderOutputDir(builderArgs));

const require = createRequire(import.meta.url);
const pkgPath = require.resolve("electron-builder/package.json");
const pkg = require(pkgPath);
const binEntry = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.["electron-builder"];
if (!binEntry) {
	console.error("✖ 未找到 electron-builder 的 bin 入口，请检查依赖是否已安装");
	process.exit(1);
}

const cliPath = join(dirname(pkgPath), binEntry);
const child = spawn(process.execPath, [cliPath, ...builderArgs], {
	stdio: "inherit",
	env: withElectronMirror(),
});

child.on("error", (err) => {
	console.error(`✖ 启动 electron-builder 失败: ${err.message}`);
	process.exit(1);
});
child.on("exit", (code, signal) => {
	if (signal) {
		console.error(`✖ electron-builder 被信号终止: ${signal}`);
		process.exit(1);
	}
	process.exit(code ?? 1);
});

#!/usr/bin/env node

import { compareVersions } from "../bin/lib/version-compare.mjs";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PKG = "@earendil-works/pi-coding-agent";

const VIEW_TIMEOUT_MS = 30_000;

const USE_SHELL = process.platform === "win32";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
	const out = { checkOnly: false, allowOutdated: false };
	for (const arg of argv) {
		if (arg === "--check-only") out.checkOnly = true;
		else if (arg === "--allow-outdated") out.allowOutdated = true;
	}
	return out;
}

function readInstalledVersion() {
	try {
		const pj = join(repoRoot, "node_modules", PKG, "package.json");
		if (!existsSync(pj)) return null;
		const info = JSON.parse(readFileSync(pj, "utf8"));
		return typeof info?.version === "string" && info.version ? info.version : null;
	} catch {
		return null;
	}
}

function quoteArg(arg) {
	if (!/^[\w@./+=:,~-]+$/.test(arg)) return `"${arg.replace(/"/g, '""')}"`;
	return arg;
}

function run(argv, timeoutMs) {
	const display = argv.map(quoteArg).join(" ");
	return new Promise((resolvePromise) => {
		let child;
		try {

			child = USE_SHELL
				? spawn(display, { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, shell: true })
				: spawn(argv[0], argv.slice(1), {
						cwd: repoRoot,
						stdio: ["ignore", "pipe", "pipe"],
						windowsHide: true,
					});
		} catch (err) {
			resolvePromise({ code: null, stdout: "", stderr: String(err), timedOut: false });
			return;
		}
		let stdout = "";
		let stderr = "";
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			try {
				child.kill();
			} catch {}
		}, timeoutMs);
		timer.unref?.();
		child.stdout?.on("data", (chunk) => {
			stdout += String(chunk);
		});
		child.stderr?.on("data", (chunk) => {
			stderr += String(chunk);
		});
		child.once("error", () => {
			clearTimeout(timer);
			resolvePromise({ code: null, stdout, stderr, timedOut });
		});
		child.once("close", (code) => {
			clearTimeout(timer);
			resolvePromise({ code, stdout, stderr, timedOut });
		});
	});
}

async function queryLatest() {
	for (let attempt = 0; attempt < 2; attempt += 1) {
		const res = await run(["npm", "view", `${PKG}@latest`, "version", "--fetch-retries=1"], VIEW_TIMEOUT_MS);
		if (!res.timedOut && res.code === 0) {
			const version = String(res.stdout ?? "")
				.split(/\r?\n/)
				.map((line) => line.trim())
				.filter(Boolean)
				.pop();
			if (version && /^\d+\.\d+\.\d+/.test(version)) return version;
		}
	}
	return null;
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	if (args.allowOutdated) {
		console.warn("[ensure-latest-engine] --allow-outdated: skip engine freshness check.");
		return 0;
	}
	const installed = readInstalledVersion();
	const latest = await queryLatest();
	if (!latest) {
		console.warn("[ensure-latest-engine] cannot reach npm registry (offline/timeout); keep bundled engine as-is.");
		return 0;
	}
	if (installed && compareVersions(installed, latest) >= 0) {
		console.log(`[ensure-latest-engine] bundled ${PKG} v${installed} is up to date (>= v${latest}).`);
		return 0;
	}
	if (args.checkOnly) {
		console.warn(`[ensure-latest-engine] bundled ${PKG} v${installed ?? "(missing)"} lags behind latest v${latest}.`);
		return 1;
	}
	console.log(
		`[ensure-latest-engine] updating bundled ${PKG} v${installed ?? "(missing)"} → v${latest} ` +
			`via \`npm update ${PKG}\` (package.json range covers it; only package.json/lock/node_modules change)…`,
	);
	const res = await run(["npm", "update", PKG], 300_000);
	if (res.code !== 0) {
		console.warn(
			`[ensure-latest-engine] \`npm update ${PKG}\` failed (code ${res.code ?? "timeout"}); ` +
				"keep going with the existing bundled copy.",
		);
		return 0;
	}
	const after = readInstalledVersion();
	console.log(`[ensure-latest-engine] done; bundled ${PKG} is now v${after ?? "unknown"}.`);
	return 0;
}

const code = await main();
process.exit(code);

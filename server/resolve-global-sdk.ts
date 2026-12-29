import { registerBashProcessPatch } from "./patch-bash-process.js";
import { registerExecutableLookupPatch } from "./patch-executable-lookup.js";
import { registerExtensionRunnerPatch } from "./patch-extension-runner.js";
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { compareVersions, sdkCopies, type SdkCopy } from "./sdk-origin.js";

const PKG = "@earendil-works/pi-coding-agent";

const BUNDLED_MODES = new Set(["bundled", "0", "off", "false", "no"]);

export function findBundledCopy(copies: SdkCopy[], fromFile: string = import.meta.url): SdkCopy | null {
	const filePath = fromFile.startsWith("file:") ? fileURLToPath(fromFile) : fromFile;
	let cur = dirname(filePath);
	let pkgRoot: string | null = null;
	for (let i = 0; i < 5; i++) {
		const pj = join(cur, "package.json");
		if (existsSync(pj)) {
			try {
				const info = JSON.parse(readFileSync(pj, "utf8"));
				if (info?.name === "pi-web-ui") {
					pkgRoot = cur;
					break;
				}
			} catch {}
		}
		const p = dirname(cur);
		if (p === cur) break;
		cur = p;
	}
	if (!pkgRoot) {
		return copies[0] ?? null;
	}
	const expectedBundledPath = join(pkgRoot, "node_modules", PKG, "package.json").replace(/\\/g, "/");
	return copies.find((c) => c.path.replace(/\\/g, "/") === expectedBundledPath) ?? null;
}

export function isSdkCopyUsable(copy: SdkCopy): boolean {
	if (!existsSync(copy.path)) return true;
	try {
		const pkgDir = dirname(copy.path);
		const raw = readFileSync(copy.path, "utf8");
		const info = JSON.parse(raw);
		if (info?.name && info.name !== PKG) return false;

		const mainRel = typeof info?.main === "string" ? info.main : "dist/index.js";
		const mainFile = join(pkgDir, mainRel);
		if (!existsSync(mainFile) || statSync(mainFile).size === 0) return false;

		const sessionFile = join(pkgDir, "dist", "core", "agent-session.js");
		if (existsSync(sessionFile)) {
			const stat = statSync(sessionFile);
			if (stat.size < 10000) return false;
			const fd = openSync(sessionFile, "r");
			try {
				const buf = Buffer.alloc(Math.min(2048, stat.size));
				readSync(fd, buf, 0, buf.length, Math.max(0, stat.size - buf.length));
				const tail = buf.toString("utf8").trim();
				if (!tail.includes("sourceMappingURL") && !tail.endsWith("}") && !tail.endsWith("};")) {
					return false;
				}
			} finally {
				closeSync(fd);
			}
		}
		return true;
	} catch {
		return false;
	}
}

export function pickGlobalSdk(
	copies: SdkCopy[],
	mode: string | undefined,
	bundledCopy: SdkCopy | null = copies[0] ?? null,
	isUsable: (copy: SdkCopy) => boolean = isSdkCopyUsable,
): SdkCopy | null {
	if (BUNDLED_MODES.has((mode ?? "global").trim().toLowerCase())) return null;

	const validCopies = copies.filter(isUsable);
	const validBundled = bundledCopy && isUsable(bundledCopy) ? bundledCopy : null;

	if (process.env.KEEL_SDK_DIR) {
		const hostCopy = validCopies.find((c) => dirname(c.path) === process.env.KEEL_SDK_DIR);
		if (hostCopy && (!validBundled || compareVersions(hostCopy.version, validBundled.version) >= 0)) {
			return hostCopy;
		}
	}

	if (!validBundled) {
		if (validCopies.length === 0) return null;
		let best: SdkCopy = validCopies[0];
		for (const copy of validCopies.slice(1)) {
			if (compareVersions(copy.version, best.version) > 0) {
				best = copy;
			}
		}
		return best;
	}

	let best: SdkCopy | null = null;
	for (const copy of validCopies) {
		if (copy.path === validBundled.path) continue;
		if (
			compareVersions(copy.version, validBundled.version) > 0 &&
			(!best || compareVersions(copy.version, best.version) > 0)
		) {
			best = copy;
		}
	}
	return best;
}

export function registerGlobalSdkPreference(mode = process.env.KEEL_SDK, fromFile = import.meta.url): SdkCopy | null {
	try {
		const copies = sdkCopies(fromFile);
		for (const copy of copies) {
			if (existsSync(copy.path) && !isSdkCopyUsable(copy)) {
				console.warn(
					`[pi-web-ui] SDK copy at ${copy.path} (v${copy.version}) appears incomplete or damaged, skipping.`,
				);
			}
		}
		const bundled = findBundledCopy(copies, fromFile);
		const chosen = pickGlobalSdk(copies, mode, bundled);
		if (!chosen) return null;
		registerHooks({
			resolve(specifier, context, nextResolve) {
				if (specifier === PKG) {
					try {
						return nextResolve(specifier, { ...context, parentURL: pathToFileURL(chosen.path).href });
					} catch {
						return nextResolve(specifier, context);
					}
				}
				if (specifier === "typebox") {
					try {
						return nextResolve(specifier, context);
					} catch {
						try {
							return nextResolve(specifier, { ...context, parentURL: pathToFileURL(chosen.path).href });
						} catch {
							return nextResolve(specifier, context);
						}
					}
				}
				return nextResolve(specifier, context);
			},
		});
		return chosen;
	} catch {
		return null;
	}
}

registerBashProcessPatch();
registerExecutableLookupPatch();
registerExtensionRunnerPatch();
const used = registerGlobalSdkPreference();
if (used) {
	console.log(
		`[pi-web-ui] following a newer pi SDK on this machine: ${used.path} (v${used.version}; ` +
			"set KEEL_SDK=bundled to pin the bundled copy)",
	);
}

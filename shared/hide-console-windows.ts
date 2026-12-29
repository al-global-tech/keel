import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";

const INSTALLED = Symbol.for("pi-web-ui.hide-console-windows");
const PATCHED = ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"] as const;

export function hiddenConsoleArgs(name: string, args: readonly unknown[]): unknown[] {
	const result = [...args];
	const index = name === "exec" || name === "execSync" ? 1 : Array.isArray(result[1]) ? 2 : 1;
	const options = result[index];
	if (options !== null && typeof options === "object") result[index] = { windowsHide: true, ...options };
	else result.splice(index, options == null ? 1 : 0, { windowsHide: true });
	return result;
}

export type SpawnLike = ((...a: unknown[]) => unknown) & {
	[promisify.custom]?: (...a: unknown[]) => unknown;
};

export function wrapForHiddenConsole(apiName: string, original: SpawnLike): SpawnLike {
	const wrapped: SpawnLike = function (this: unknown, ...args: unknown[]): unknown {
		return Reflect.apply(original, this, hiddenConsoleArgs(apiName, args));
	};
	const promisified = original[promisify.custom];
	if (typeof promisified === "function") {
		wrapped[promisify.custom] = function (this: unknown, ...args: unknown[]): unknown {
			return Reflect.apply(promisified, this, hiddenConsoleArgs(apiName, args));
		};
	}
	return wrapped;
}

export function hideConsoleWindows(): boolean {
	if (process.platform !== "win32") return false;
	const api = childProcess as unknown as Record<string, SpawnLike> & Record<symbol, boolean>;
	if (api[INSTALLED]) return false;
	Object.defineProperty(childProcess, INSTALLED, { value: true });
	for (const name of PATCHED) {
		const original = api[name];
		if (typeof original !== "function") continue;
		api[name] = wrapForHiddenConsole(name, original);
	}
	syncBuiltinESMExports();
	return true;
}

if (process.platform === "win32" && process.env.KEEL_SHOW_CONSOLE !== "1") hideConsoleWindows();

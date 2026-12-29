// AUTO-GENERATED FILE — 不要手改。
// 来源：shared/hide-console-windows.ts（npm run build:server 编译产物整份搬运）
// 重新生成：npm run gen:bin-mirrors（npm run build:server 末尾也会跑）
// 守卫：tests/unit/bin-mirror.test.ts 与 dist/shared/hide-console-windows.js 逐字节比对，漂移即红。
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";
const INSTALLED = Symbol.for("pi-web-ui.hide-console-windows");
const PATCHED = ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"];
export function hiddenConsoleArgs(name, args) {
	const result = [...args];
	const index = name === "exec" || name === "execSync" ? 1 : Array.isArray(result[1]) ? 2 : 1;
	const options = result[index];
	if (options !== null && typeof options === "object") result[index] = { windowsHide: true, ...options };
	else result.splice(index, options == null ? 1 : 0, { windowsHide: true });
	return result;
}
export function wrapForHiddenConsole(apiName, original) {
	const wrapped = function (...args) {
		return Reflect.apply(original, this, hiddenConsoleArgs(apiName, args));
	};
	const promisified = original[promisify.custom];
	if (typeof promisified === "function") {
		wrapped[promisify.custom] = function (...args) {
			return Reflect.apply(promisified, this, hiddenConsoleArgs(apiName, args));
		};
	}
	return wrapped;
}
export function hideConsoleWindows() {
	if (process.platform !== "win32") return false;
	const api = childProcess;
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

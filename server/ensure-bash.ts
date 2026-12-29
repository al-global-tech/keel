import { delimiter } from "node:path";
import {
	bashCandidates,
	installWindowsBash,
	resolveWindowsBash,
	windowsBashDir,
	windowsBashPath,
} from "./windows-bash.js";

export { bashCandidates, resolveWindowsBash, windowsBashDir, windowsBashPath };

export function hasGitBash(): boolean {
	return resolveWindowsBash() !== null;
}

export function prependWindowsBashToPath(env: NodeJS.ProcessEnv = process.env): string {
	const dir = windowsBashDir();
	const current = env.PATH ?? env.Path ?? "";
	if (!current.split(delimiter).includes(dir)) env.PATH = `${dir}${delimiter}${current}`;
	return env.PATH ?? "";
}

let pending: Promise<string | null> | null = null;

export function ensureWindowsBash(): Promise<string | null> {
	if (process.platform !== "win32") return Promise.resolve(null);
	pending ??= (async () => {
		const ready = resolveWindowsBash();
		if (ready) return ready;
		const result = await installWindowsBash();
		if (result.ok) {
			console.log(`[bash] installed busybox bash: ${result.path}`);
			return result.path;
		}
		console.warn(
			`[bash] no bash available (${result.reason}); command execution will refuse until Git for Windows is installed or KEEL_SHELL is set`,
		);
		pending = null;
		return null;
	})();
	return pending;
}

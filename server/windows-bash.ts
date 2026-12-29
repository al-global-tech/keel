import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { resolveDefaultDataDir } from "../shared/data-dir.js";
import { writeAtomic } from "./atomic-file.js";
import { runProcess } from "./run-process.js";

export const BUSYBOX_PIN = {
	url: "https://frippery.org/files/busybox/busybox-w64u-FRP-6354-g5f09fb446.exe",
	sha256: "36b266923fc5765b42f5f981319f39568498fba60b53ccf26e8fc1e575e2a9a9",
} as const;

const DOWNLOAD_TIMEOUT_MS = 60_000;

const BASH_FILE = "bash.exe";
const BASH_LIKE = /(?:^|[\\/])(?:bash|sh|zsh|dash)(?:\.exe)?$/i;

export function windowsBashDir(dataDir: string = resolveDefaultDataDir()): string {
	return join(dataDir, "bin");
}

export function windowsBashPath(dataDir?: string): string {
	return join(windowsBashDir(dataDir), BASH_FILE);
}

export function bashCandidates(env: NodeJS.ProcessEnv = process.env, dataDir?: string): string[] {
	const pf = env.ProgramFiles;
	const pf86 = env["ProgramFiles(x86)"];
	const local = env.LOCALAPPDATA;
	return [
		env.KEEL_SHELL ?? "",
		env.KEEL_BUNDLED_BASH ?? "",
		env.SHELL ?? "",
		pf ? join(pf, "Git", "bin", BASH_FILE) : "",
		pf86 ? join(pf86, "Git", "bin", BASH_FILE) : "",
		local ? join(local, "Programs", "Git", "bin", BASH_FILE) : "",
		windowsBashPath(dataDir),
	].filter((candidate) => candidate !== "" && BASH_LIKE.test(candidate));
}

export function resolveWindowsBash(
	env: NodeJS.ProcessEnv = process.env,
	exists: (path: string) => boolean = existsSync,
	dataDir?: string,
): string | null {
	for (const candidate of bashCandidates(env, dataDir)) {
		if (exists(candidate)) return candidate;
	}
	return null;
}

export async function verifyBash(path: string): Promise<boolean> {
	const probe = await runProcess({ cmd: path, args: ["-c", "echo keel-bash-ok"], timeoutMs: 15_000 });
	return probe.code === 0 && probe.stdout.includes("keel-bash-ok");
}

export type BashInstallResult =
	| { readonly ok: true; readonly path: string; readonly downloaded: boolean }
	| { readonly ok: false; readonly reason: string };

export async function installWindowsBash(
	options: { readonly target?: string; readonly force?: boolean } = {},
): Promise<BashInstallResult> {
	if (process.platform !== "win32") return { ok: false, reason: "not-windows" };
	const target = options.target ?? windowsBashPath();
	if (!options.force && existsSync(target) && (await verifyBash(target))) {
		return { ok: true, path: target, downloaded: false };
	}
	let bytes: Buffer;
	try {
		const res = await fetch(BUSYBOX_PIN.url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
		if (!res.ok) return { ok: false, reason: `http-${res.status}` };
		bytes = Buffer.from(await res.arrayBuffer());
	} catch (error) {
		return { ok: false, reason: `fetch-failed: ${error instanceof Error ? error.message : String(error)}` };
	}
	const digest = createHash("sha256").update(bytes).digest("hex");
	if (digest !== BUSYBOX_PIN.sha256) return { ok: false, reason: "sha256-mismatch" };
	try {
		await writeAtomic(target, bytes);
	} catch (error) {
		return { ok: false, reason: `write-failed: ${error instanceof Error ? error.message : String(error)}` };
	}
	if (!(await verifyBash(target))) return { ok: false, reason: "self-test-failed" };
	return { ok: true, path: target, downloaded: true };
}

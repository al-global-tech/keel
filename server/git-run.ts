import { firstLine, runProcess, type RunProcessResult } from "./run-process.js";

export const GIT_DEFAULT_TIMEOUT_MS = 15_000;
export const GIT_DEFAULT_MAX_BYTES = 16 * 1024 * 1024;

export function gitEnv(extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	return { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", ...extra };
}

export function stripGitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
	const out = { ...env };
	for (const key of Object.keys(out)) if (/^GIT_/i.test(key)) delete out[key];
	return out;
}

export interface RunGitOptions {
	cwd: string;

	timeoutMs?: number;

	maxBytes?: number;
	signal?: AbortSignal;

	input?: string | Buffer;
	onLine?: (line: string) => void;
	onStderrLine?: (line: string) => void;

	env?: NodeJS.ProcessEnv;

	cleanEnv?: boolean;

	config?: readonly string[];

	globalArgs?: readonly string[];

	quotepath?: boolean;

	trim?: boolean;

	overflow?: "truncate" | "kill";

	stopTimeoutMs?: number;

	onSpawn?: (pid: number) => void;
}

export interface RunGitResult extends RunProcessResult {

	ok: boolean;
}

export async function runGit(args: readonly string[], opts: RunGitOptions): Promise<RunGitResult> {
	const config = [
		...(opts.quotepath === false ? [] : ["-c", "core.quotepath=false"]),
		...(opts.config ?? []).flatMap((entry) => ["-c", entry]),
	];
	const result = await runProcess({
		cmd: "git",
		args: [...(opts.globalArgs ?? []), ...config, ...args],
		cwd: opts.cwd,
		env: opts.cleanEnv ? { ...opts.env } : gitEnv(opts.env),
		...(opts.cleanEnv ? { inheritEnv: stripGitEnv() } : {}),
		timeoutMs: opts.timeoutMs ?? GIT_DEFAULT_TIMEOUT_MS,
		maxBytes: opts.maxBytes ?? GIT_DEFAULT_MAX_BYTES,
		...(opts.signal ? { signal: opts.signal } : {}),
		...(opts.input === undefined ? {} : { input: opts.input }),
		...(opts.onLine ? { onLine: opts.onLine } : {}),
		...(opts.onStderrLine ? { onStderrLine: opts.onStderrLine } : {}),
		...(opts.overflow ? { overflow: opts.overflow } : {}),
		...(opts.stopTimeoutMs ? { stopTimeoutMs: opts.stopTimeoutMs } : {}),
		...(opts.onSpawn ? { onSpawn: opts.onSpawn } : {}),
	});
	const stdout = opts.trim === false ? result.stdout : result.stdout.trim();
	const stderr = opts.trim === false ? result.stderr : result.stderr.trim();
	return { ...result, stdout, stderr, ok: result.code === 0 };
}

export function gitFailureMessage(result: RunGitResult, fallback = "git command failed"): string {
	if (result.spawnError) return result.spawnError;
	if (result.timedOut) return `git 命令超时（> ${GIT_DEFAULT_TIMEOUT_MS / 1000}s）`;
	if (result.aborted) return "git 命令已取消";
	return firstLine(result.stderr) || firstLine(result.stdout) || `${fallback}（退出码 ${result.code ?? "?"}）`;
}

export async function runGitText(args: readonly string[], opts: RunGitOptions, fallback?: string): Promise<string> {
	const result = await runGit(args, opts);
	if (!result.ok) throw new Error(gitFailureMessage(result, fallback));
	return result.stdout;
}

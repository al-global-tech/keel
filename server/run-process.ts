import { spawn } from "node:child_process";
import { launchSpawnOptions, tryResolveCommand, type CommandSpawnOptions } from "../shared/command-spawn.js";
import { killPidTree, pidAlive } from "./process-utils.js";

const DEFAULT_MAX_BYTES = 1024 * 1024;

export interface RunProcessOptions {
	cmd: string;
	args?: readonly string[];
	cwd?: string;

	env?: NodeJS.ProcessEnv;

	inheritEnv?: NodeJS.ProcessEnv;
	timeoutMs?: number;
	signal?: AbortSignal;

	input?: string | Buffer;

	onLine?: (line: string) => void;
	onStderrLine?: (line: string) => void;

	maxBytes?: number;

	overflow?: "truncate" | "kill";

	stopTimeoutMs?: number;

	onSpawn?: (pid: number) => void;

	keepColor?: boolean;

	resolve?: Omit<CommandSpawnOptions, "env" | "cwd">;
}

export interface RunProcessResult {

	code: number | null;

	signal?: NodeJS.Signals | null;
	stdout: string;
	stderr: string;
	timedOut: boolean;
	aborted: boolean;

	unstopped?: boolean;

	overflowed?: boolean;

	pid?: number;

	spawnError?: string;
}

export function firstLine(text: string | undefined | null): string {
	const line = String(text ?? "")
		.split(/\r?\n/)
		.map((s) => s.trim())
		.find((s) => s !== "");
	return line ?? "";
}

export async function runProcess(opts: RunProcessOptions): Promise<RunProcessResult> {
	const maxBytes = Math.max(1024, Number(opts.maxBytes ?? DEFAULT_MAX_BYTES) || DEFAULT_MAX_BYTES);
	const stopGraceMs = Math.max(0, Number(opts.stopTimeoutMs ?? 0) || 0);
	const killOnOverflow = opts.overflow === "kill";
	const env: NodeJS.ProcessEnv = {
		...(opts.inheritEnv ?? process.env),
		...(opts.keepColor ? {} : { NO_COLOR: "1" }),
		...opts.env,
	};

	return await new Promise<RunProcessResult>((settle) => {
		let child: ReturnType<typeof spawn>;

		const launch = tryResolveCommand(opts.cmd, opts.args ?? [], { ...opts.resolve, env, cwd: opts.cwd });
		try {
			child = spawn(launch.file, launch.args, {
				cwd: opts.cwd,
				env,
				stdio: ["pipe", "pipe", "pipe"],
				windowsHide: true,

				detached: process.platform !== "win32",
				...launchSpawnOptions(launch),
			});
		} catch (err) {
			settle({
				code: null,
				stdout: "",
				stderr: "",
				timedOut: false,
				aborted: false,
				spawnError: launch.resolutionError ?? (err instanceof Error ? err.message : String(err)),
			});
			return;
		}

		const pid = typeof child.pid === "number" ? child.pid : undefined;
		if (pid && opts.onSpawn) {
			try {
				opts.onSpawn(pid);
			} catch {}
		}

		let stdout = "";
		let stderr = "";
		let bytesOut = 0;
		let bytesErr = 0;
		let timedOut = false;
		let aborted = false;
		let unstopped = false;
		let overflowed = false;
		let settled = false;
		let pendingOut = "";
		let pendingErr = "";
		let timer: NodeJS.Timeout | undefined;
		let onAbort: (() => void) | undefined;

		const pushLine = (line: string, sink: ((line: string) => void) | undefined) => {
			if (line === "" || !sink) return;
			try {
				sink(line.replace(/\r$/, ""));
			} catch {}
		};

		const finish = (code: number | null, signal: NodeJS.Signals | null = null, spawnError?: string) => {
			if (settled) return;
			settled = true;
			if (timer) clearTimeout(timer);
			if (onAbort) opts.signal?.removeEventListener("abort", onAbort);
			if (pendingOut) pushLine(pendingOut, opts.onLine);
			if (pendingErr) pushLine(pendingErr, opts.onStderrLine);
			settle({
				code,
				signal,
				stdout,
				stderr,
				timedOut,
				aborted,
				...(unstopped ? { unstopped: true } : {}),
				...(overflowed ? { overflowed: true } : {}),
				...(pid ? { pid } : {}),
				...(spawnError ? { spawnError } : {}),
			});
		};

		const watchStop = (targetPid: number) => {
			if (!(stopGraceMs > 0) || !(targetPid > 1)) return;
			const deadline = Date.now() + stopGraceMs;
			let goneAt = 0;
			const tick = () => {
				if (settled) return;
				const now = Date.now();
				if (!pidAlive(targetPid)) {

					goneAt ||= now;
					if (now - goneAt >= 150) {
						finish(null);
						return;
					}
				} else if (now >= deadline) {
					unstopped = true;
					finish(null);
					return;
				}
				setTimeout(tick, 50).unref?.();
			};
			setTimeout(tick, 50).unref?.();
		};

		const killTree = (reason: "timeout" | "abort" | "overflow") => {
			if (settled) return;
			if (reason === "timeout") timedOut = true;
			else if (reason === "abort") aborted = true;
			if (pid && pid > 1) void killPidTree(pid).catch(() => {});
			try {
				child.kill();
			} catch {}
			if (pid) watchStop(pid);
		};

		const overLimit = () => bytesOut + bytesErr > maxBytes;
		const feed = (chunk: Buffer, which: "out" | "err") => {
			const text = chunk.toString();
			if (which === "out") bytesOut += chunk.length;
			else bytesErr += chunk.length;
			if (which === "out") {
				stdout = (stdout + text).slice(-maxBytes);
				if (opts.onLine) {
					pendingOut += text;
					let idx: number;
					while ((idx = pendingOut.indexOf("\n")) >= 0) {
						pushLine(pendingOut.slice(0, idx), opts.onLine);
						pendingOut = pendingOut.slice(idx + 1);
					}
					if (pendingOut.length > 8192) {
						pushLine(pendingOut, opts.onLine);
						pendingOut = "";
					}
				}
			} else {
				stderr = (stderr + text).slice(-maxBytes);
				if (opts.onStderrLine) {
					pendingErr += text;
					let idx: number;
					while ((idx = pendingErr.indexOf("\n")) >= 0) {
						pushLine(pendingErr.slice(0, idx), opts.onStderrLine);
						pendingErr = pendingErr.slice(idx + 1);
					}
					if (pendingErr.length > 8192) {
						pushLine(pendingErr, opts.onStderrLine);
						pendingErr = "";
					}
				}
			}
			if (killOnOverflow && !overflowed && overLimit()) {
				overflowed = true;
				killTree("overflow");
			}
		};

		child.stdout?.on("data", (chunk: Buffer) => feed(chunk, "out"));
		child.stderr?.on("data", (chunk: Buffer) => feed(chunk, "err"));

		child.stdin?.on("error", () => {});
		child.stdin?.end(opts.input ?? undefined);

		if (opts.timeoutMs && opts.timeoutMs > 0) {
			timer = setTimeout(() => killTree("timeout"), opts.timeoutMs);
			timer.unref?.();
		}
		if (opts.signal) {
			onAbort = () => killTree("abort");
			if (opts.signal.aborted) onAbort();
			else opts.signal.addEventListener("abort", onAbort, { once: true });
		}

		child.once("error", (err) => finish(null, null, launch.resolutionError ?? err.message));
		child.once("close", (code, signal) => finish(code, signal ?? null));
	});
}

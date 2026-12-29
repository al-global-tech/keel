import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import type { PluginDef } from "../kernel/types.js";
import type {
	DirEntry,
	ExecOptions,
	ExecResult,
	ExecutionBackend,
	PathGuard,
	ShellResolver,
	ShellSpec,
} from "./types.js";

const DEFAULT_BASH_TIMEOUT_SEC = 120;
const MAX_BASH_TIMEOUT_SEC = 3600;

const MAX_OUTPUT_BYTES = 50 * 1024;

const NO_SHELL_MESSAGE =
	"No shell available: install Git for Windows (or set KEEL_SHELL to a bash path). " +
	"The command was not executed; this engine never falls back to cmd.exe.";

const platformShell: ShellResolver = (command) =>
	process.platform === "win32"
		? { file: "cmd.exe", args: ["/d", "/s", "/c", command] }
		: { file: "/bin/sh", args: ["-lc", command] };

export function decodeExecOutput(bytes: Buffer): string {
	if (bytes.length === 0) return "";

	for (let cut = 0; cut < 4 && cut < bytes.length; cut++) {
		try {
			return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, bytes.length - cut));
		} catch {}
	}
	try {
		return new TextDecoder("gbk").decode(bytes);
	} catch {
		return bytes.toString("latin1");
	}
}

function resolveExecTimeoutMs(requestedMs?: number): number {
	if (typeof requestedMs === "number" && Number.isFinite(requestedMs) && requestedMs > 0) {
		return Math.min(Math.ceil(requestedMs), MAX_BASH_TIMEOUT_SEC * 1000);
	}
	const envSec = Number(process.env.KEEL_BASH_TIMEOUT_SEC);
	if (Number.isFinite(envSec) && envSec > 0) {
		return Math.min(Math.ceil(envSec), MAX_BASH_TIMEOUT_SEC) * 1000;
	}
	return DEFAULT_BASH_TIMEOUT_SEC * 1000;
}

export class PathOutsideRootsError extends Error {
	readonly code = "path_outside_roots";
	readonly target: string;
	readonly cwd: string;

	constructor(target: string, cwd: string) {
		super(`Path "${target}" is outside the authorized workspace (${cwd}); refused (fail-closed)`);
		this.name = "PathOutsideRootsError";
		this.target = target;
		this.cwd = cwd;
	}
}

export interface LocalBackendOptions {

	readonly pathGuard: PathGuard;

	readonly shell?: ShellResolver;
}

export class LocalExecutionBackend implements ExecutionBackend {
	readonly kind = "local" as const;
	readonly cwd: string;
	private readonly pathGuard: PathGuard;
	private readonly shell: ShellResolver;

	constructor(cwd: string, options: LocalBackendOptions) {
		this.cwd = resolve(cwd);
		this.pathGuard = options.pathGuard;
		this.shell = options.shell ?? platformShell;
	}

	private resolvePath(target: string): string {
		const full = isAbsolute(target) ? target : resolve(this.cwd, target);
		if (!this.pathGuard(full)) throw new PathOutsideRootsError(full, this.cwd);
		return full;
	}

	async readFile(path: string): Promise<string> {
		return readFile(this.resolvePath(path), "utf8");
	}

	async writeFile(path: string, content: string): Promise<void> {
		const full = this.resolvePath(path);
		await mkdir(dirname(full), { recursive: true });
		await writeFile(full, content, "utf8");
	}

	async listDir(path = "."): Promise<readonly DirEntry[]> {
		const entries = await readdir(this.resolvePath(path), { withFileTypes: true });
		return entries
			.map<DirEntry>((e) => ({
				name: e.name,
				kind: e.isDirectory() ? "dir" : e.isFile() ? "file" : e.isSymbolicLink() ? "symlink" : "other",
			}))
			.sort((a, b) => a.name.localeCompare(b.name));
	}

	exec(command: string, opts: ExecOptions = {}): Promise<ExecResult> {
		const spec: ShellSpec | null = this.shell(command);
		if (!spec) {

			return Promise.resolve({ exitCode: -1, stdout: "", stderr: NO_SHELL_MESSAGE, timedOut: false, aborted: false });
		}
		let cwd: string;
		try {
			cwd = opts.cwd ? this.resolvePath(opts.cwd) : this.cwd;
		} catch (error) {

			const message = error instanceof Error ? error.message : String(error);
			return Promise.resolve({ exitCode: -1, stdout: "", stderr: message, timedOut: false, aborted: false });
		}
		const timeoutMs = resolveExecTimeoutMs(opts.timeoutMs);
		const signal = opts.signal;

		return new Promise<ExecResult>((resolveResult) => {
			if (signal?.aborted) {
				resolveResult({ exitCode: -1, stdout: "", stderr: "Aborted", timedOut: false, aborted: true });
				return;
			}

			const child = spawn(spec.file, [...spec.args], { cwd, stdio: ["ignore", "pipe", "pipe"] });

			let stdout: Buffer = Buffer.alloc(0);
			let stderr: Buffer = Buffer.alloc(0);
			let stdoutTruncated = false;
			let stderrTruncated = false;
			let timedOut = false;
			let aborted = false;
			let settled = false;

			const appendBounded = (cur: Buffer, chunk: Buffer): { next: Buffer; truncated: boolean } => {
				const combined = Buffer.concat([cur, chunk]);
				if (combined.length <= MAX_OUTPUT_BYTES) return { next: combined, truncated: false };

				return { next: combined.subarray(combined.length - MAX_OUTPUT_BYTES), truncated: true };
			};

			child.stdout.on("data", (buf: Buffer) => {
				const res = appendBounded(stdout, buf);
				stdout = res.next;
				if (res.truncated) stdoutTruncated = true;
			});
			child.stderr.on("data", (buf: Buffer) => {
				const res = appendBounded(stderr, buf);
				stderr = res.next;
				if (res.truncated) stderrTruncated = true;
			});

			const killChild = () => {
				try {
					child.kill("SIGTERM");
				} catch {}
			};

			const timer = setTimeout(() => {
				timedOut = true;
				killChild();
			}, timeoutMs);

			const onAbort = () => {
				aborted = true;
				killChild();
			};
			signal?.addEventListener("abort", onAbort, { once: true });

			const finish = (exitCode: number) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				signal?.removeEventListener("abort", onAbort);
				const finalStdout = decodeExecOutput(stdout);
				const finalStderr = decodeExecOutput(stderr);
				resolveResult({
					exitCode,
					stdout: stdoutTruncated ? `[...output truncated to last 50KB...]\n${finalStdout}` : finalStdout,
					stderr: stderrTruncated ? `[...stderr truncated to last 50KB...]\n${finalStderr}` : finalStderr,
					timedOut,
					aborted,
				});
			};

			child.on("error", (err) => {
				const message = Buffer.from(err.message, "utf8");
				stderr = stderr.length > 0 ? Buffer.concat([stderr, Buffer.from("\n"), message]) : message;
				finish(-1);
			});
			child.on("close", (code) => {
				finish(typeof code === "number" ? code : -1);
			});
		});
	}
}

export function createLocalBackendPlugin(cwd: string, options: LocalBackendOptions): PluginDef {
	return {
		id: "exec-backend",
		description: "Local filesystem and shell execution backend",
		provides: ["execBackend"],
		apply(ctx) {
			ctx.provide("execBackend", new LocalExecutionBackend(cwd, options));
		},
	};
}

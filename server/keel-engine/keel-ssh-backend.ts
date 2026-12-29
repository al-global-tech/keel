import { posix } from "node:path";
import {
	PathOutsideRootsError,
	type DirEntry,
	type ExecOptions,
	type ExecResult,
	type ExecutionBackend,
	type PluginDef,
} from "../../keel-engine/src/index.js";

export interface RemoteSshTransport {
	execInWorkspace(
		uri: string,
		command: string,
		opts?: { cwd?: string; timeoutMs?: number; signal?: AbortSignal },
	): Promise<{ stdout: string; stderr: string; exitCode: number }>;
	sftpReadFile(uri: string, remoteAbsPath: string, maxBytes?: number): Promise<{ data: Buffer; size: number }>;
	sftpWriteFile(
		uri: string,
		remoteAbsPath: string,
		content: Buffer | string,
		opts?: { createParents?: boolean; flag?: string; signal?: AbortSignal; timeoutMs?: number },
	): Promise<void>;
	sftpReaddir(
		uri: string,
		remoteAbsPath: string,
	): Promise<Array<{ name: string; type: "dir" | "file"; size: number; mtime: number }>>;
	sftpStat(
		uri: string,
		remoteAbsPath: string,
	): Promise<{ isDirectory: boolean; isFile: boolean; size: number; mtime: number }>;
}

export interface RemoteSshTarget {
	readonly uri: string;
	readonly root: string;
	readonly transport: RemoteSshTransport;
}

export interface RemoteSshBackendOptions {
	readonly uri: string;

	readonly root: string;
	readonly transport: RemoteSshTransport;
}

export function createRemoteSshBackend(options: RemoteSshBackendOptions): ExecutionBackend {
	const { uri, transport } = options;
	const root = posix.normalize(options.root).replace(/\/+$/, "") || "/";

	const resolveInside = (target?: string): string => {
		const raw = target?.trim() || root;
		const abs = raw.startsWith("/") ? posix.normalize(raw) : posix.normalize(posix.join(root, raw));
		if (!isInsideRoot(abs, root)) throw new PathOutsideRootsError(abs, root);
		return abs;
	};

	return {
		kind: "ssh",
		cwd: root,
		async readFile(path: string): Promise<string> {
			const abs = resolveInside(path);
			const { data } = await transport.sftpReadFile(uri, abs);
			return data.toString("utf8");
		},
		async writeFile(path: string, content: string): Promise<void> {
			const abs = resolveInside(path);

			await transport.sftpWriteFile(uri, abs, content, { createParents: true });
		},
		async listDir(path?: string): Promise<readonly DirEntry[]> {
			const abs = resolveInside(path);
			const entries = await transport.sftpReaddir(uri, abs);
			return entries.map((entry) => ({ name: entry.name, kind: entry.type === "dir" ? "dir" : "file" }));
		},
		async exec(command: string, opts?: ExecOptions): Promise<ExecResult> {

			const cwd = opts?.cwd ? resolveInside(opts.cwd) : root;
			try {
				const res = await transport.execInWorkspace(uri, command, {
					cwd,
					...(opts?.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
					...(opts?.signal ? { signal: opts.signal } : {}),
				});
				return {
					exitCode: res.exitCode,
					stdout: res.stdout,
					stderr: res.stderr,
					timedOut: false,
					aborted: Boolean(opts?.signal?.aborted),
				};
			} catch (error) {

				return {
					exitCode: 1,
					stdout: "",
					stderr: error instanceof Error ? error.message : String(error),
					timedOut: false,
					aborted: Boolean(opts?.signal?.aborted),
				};
			}
		},
	};
}

export function isInsideRoot(absolutePath: string, root: string): boolean {
	if (root === "/") return absolutePath.startsWith("/");
	return absolutePath === root || absolutePath.startsWith(`${root}/`);
}

export function createRemoteBackendPlugin(target: RemoteSshTarget): PluginDef {
	return {

		id: "exec-backend",
		description: "Remote SSH execution backend (sftp + exec over the host SSH service)",
		provides: ["execBackend"],
		apply(ctx) {
			ctx.provide("execBackend", createRemoteSshBackend(target));
		},
	};
}

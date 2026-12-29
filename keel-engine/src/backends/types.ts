export interface DirEntry {
	readonly name: string;
	readonly kind: "file" | "dir" | "symlink" | "other";
}

export interface ExecOptions {
	readonly cwd?: string;
	readonly timeoutMs?: number;
	readonly signal?: AbortSignal;
}

export interface ShellSpec {
	readonly file: string;
	readonly args: readonly string[];
}

export type ShellResolver = (command: string) => ShellSpec | null;

export interface ExecResult {
	readonly exitCode: number;
	readonly stdout: string;
	readonly stderr: string;
	readonly timedOut: boolean;
	readonly aborted: boolean;
}

export type PathGuard = (absolutePath: string) => boolean;

export interface ExecutionBackend {
	readonly kind: "local" | "ssh" | "sandbox";
	readonly cwd: string;
	readFile(path: string): Promise<string>;
	writeFile(path: string, content: string): Promise<void>;
	listDir(path?: string): Promise<readonly DirEntry[]>;
	exec(command: string, opts?: ExecOptions): Promise<ExecResult>;
}

import {
	LocalExecutionBackend,
	SandboxExecRefusedError,
	type ExecOptions,
	type ExecResult,
	type ExecutionBackend,
	type PathGuard,
	type PluginDef,
	type ShellResolver,
} from "../../keel-engine/src/index.js";

export interface SandboxBackendOptions {

	readonly root: string;

	readonly pathGuard: PathGuard;
	readonly shell?: ShellResolver;

	readonly exec?: (command: string, opts: ExecOptions) => Promise<ExecResult>;
}

export function createSandboxBackend(options: SandboxBackendOptions): ExecutionBackend {

	const io = new LocalExecutionBackend(options.root, {
		pathGuard: options.pathGuard,
		...(options.shell ? { shell: options.shell } : {}),
	});
	return {
		kind: "sandbox",
		cwd: options.root,
		readFile: (path) => io.readFile(path),
		writeFile: (path, content) => io.writeFile(path, content),
		listDir: (path) => io.listDir(path),
		async exec(command: string, opts?: ExecOptions): Promise<ExecResult> {
			if (!options.exec) throw new SandboxExecRefusedError(options.root);
			return options.exec(command, opts ?? {});
		},
	};
}

export function createSandboxBackendPlugin(options: SandboxBackendOptions): PluginDef {
	return {

		id: "exec-backend",
		description:
			"Sandbox execution backend (file tools confined to the managed copy; exec refused without an OS-isolated runner)",
		provides: ["execBackend"],
		apply(ctx) {
			ctx.provide("execBackend", createSandboxBackend(options));
		},
	};
}

import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams, type StdioOptions } from "node:child_process";
import { sleep } from "./async-utils.js";
import {
	launchSpawnOptions,
	tryResolveCommand,
	type CommandLaunch,
	type CommandSpawnOptions,
} from "../shared/command-spawn.js";
import { killPidTree, pidAlive } from "./process-utils.js";

export interface SpawnChildOptions {
	cmd: string;
	args?: readonly string[];
	cwd?: string;

	env?: NodeJS.ProcessEnv;

	inheritEnv?: NodeJS.ProcessEnv;

	stdio?: StdioOptions;

	keepColor?: boolean;

	noProcessGroup?: boolean;

	detached?: boolean;

	resolve?: Omit<CommandSpawnOptions, "env" | "cwd">;
}

export interface StopOptions {

	graceMs?: number;

	timeoutMs?: number;
}

export interface SpawnedChild {
	child: ChildProcess;

	spec: CommandLaunch;

	stop(options?: StopOptions): Promise<boolean>;
}

export function spawnChildPiped(options: Omit<SpawnChildOptions, "stdio">): {
	child: ChildProcessWithoutNullStreams;
	stop: SpawnedChild["stop"];
	spec: CommandLaunch;
} {
	const spawned = spawnChild({ ...options, stdio: ["pipe", "pipe", "pipe"] });
	return { child: spawned.child as ChildProcessWithoutNullStreams, stop: spawned.stop, spec: spawned.spec };
}

export function spawnChild(options: SpawnChildOptions): SpawnedChild {
	const env: NodeJS.ProcessEnv = {
		...(options.inheritEnv ?? process.env),
		...(options.keepColor ? {} : { NO_COLOR: "1" }),
		...options.env,
	};

	const spec = tryResolveCommand(options.cmd, options.args ?? [], {
		...options.resolve,
		env,
		cwd: options.cwd,
	});
	const child = spawn(spec.file, spec.args, {
		...(options.cwd ? { cwd: options.cwd } : {}),
		env,
		stdio: options.stdio ?? ["pipe", "pipe", "pipe"],
		windowsHide: true,

		detached: options.detached ?? (options.noProcessGroup !== true && process.platform !== "win32"),
		...launchSpawnOptions(spec),
	});

	const stop = async ({ graceMs = 0, timeoutMs = 2000 }: StopOptions = {}): Promise<boolean> => {
		const pid = child.pid;
		if (typeof pid !== "number" || pid <= 1) return !pidAlive(pid ?? 0);
		if (graceMs > 0 && child.exitCode === null && child.signalCode === null) {
			try {
				child.kill("SIGTERM");
			} catch {}
			const deadline = Date.now() + graceMs;
			while (Date.now() < deadline && pidAlive(pid)) await sleep(50);
		}
		if (pidAlive(pid)) await killPidTree(pid).catch(() => {});
		const deadline = Date.now() + Math.max(0, timeoutMs);
		while (Date.now() < deadline && pidAlive(pid)) await sleep(50);
		return !pidAlive(pid);
	};

	return { child, stop, spec };
}

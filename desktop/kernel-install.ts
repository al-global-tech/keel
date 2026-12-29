import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export interface KernelServicePlanInput {
	port: number;
	dataDir: string;
	cwd: string;
	engine?: string | null;
	name?: string | null;
}

export function normalizeServiceName(name: string | null | undefined): string | null {
	const trimmed = (name ?? "").trim();
	if (!trimmed) return null;
	return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(trimmed) ? trimmed : null;
}

export function buildServiceInstallArgs(input: KernelServicePlanInput): string[] {
	const args = ["server", "install", "--port", String(input.port), "--data-dir", input.dataDir, "--cwd", input.cwd];
	const name = normalizeServiceName(input.name);
	if (name) args.push("--name", name);
	const engine = (input.engine ?? "").trim();
	if (engine && engine !== "pi" && /^[a-z-]+$/.test(engine)) args.push("--engine", engine);
	return args;
}

export function buildServiceLifecycleArgs(
	action: "status" | "restart" | "stop" | "start",
	options: { name?: string | null; dataDir?: string; port?: number | null } = {},
): string[] {
	const args = ["server", action];
	if (typeof options.port === "number" && Number.isInteger(options.port) && options.port > 0)
		args.push("--port", String(options.port));
	if (options.dataDir?.trim()) args.push("--data-dir", options.dataDir.trim());
	const normalized = normalizeServiceName(options.name);
	if (normalized) args.push("--name", normalized);
	return args;
}

export function kernelCliPath(pkgRoot: string): string {
	return join(pkgRoot, "bin", "keel.mjs");
}

export interface KernelCliResult {
	code: number;
	stdout: string;
	stderr: string;
	timedOut: boolean;
}

const KERNEL_CLI_TIMEOUT_MS = 120_000;

export function runKernelCli(
	args: string[],
	options: {
		pkgRoot: string;
		nodePath?: string;
		timeoutMs?: number;
		spawnImpl?: typeof spawn;
	},
): Promise<KernelCliResult> {
	const cli = kernelCliPath(options.pkgRoot);
	if (!existsSync(cli)) {
		return Promise.resolve({
			code: -1,
			stdout: "",
			stderr: `找不到内核 CLI：${cli}`,
			timedOut: false,
		});
	}
	const spawnImpl = options.spawnImpl ?? spawn;
	const timeoutMs = options.timeoutMs ?? KERNEL_CLI_TIMEOUT_MS;
	return new Promise<KernelCliResult>((resolvePromise) => {
		const child = spawnImpl(options.nodePath ?? process.execPath, [cli, ...args], {
			stdio: ["ignore", "pipe", "pipe"],
			env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", KEEL_LAUNCHED_BY: "desktop" },
			windowsHide: true,
		});
		let stdout = "";
		let stderr = "";
		let settled = false;
		let timedOut = false;
		const finish = (code: number): void => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolvePromise({ code, stdout, stderr, timedOut });
		};
		const timer = setTimeout(() => {
			timedOut = true;
			try {
				child.kill("SIGKILL");
			} catch {}
			finish(-1);
		}, timeoutMs);
		child.stdout?.on("data", (chunk: Buffer) => {
			stdout = (stdout + chunk.toString("utf8")).slice(-64 * 1024);
		});
		child.stderr?.on("data", (chunk: Buffer) => {
			stderr = (stderr + chunk.toString("utf8")).slice(-64 * 1024);
		});
		child.on("error", (error: Error) => {
			stderr = `${stderr}\n${error.message}`;
			finish(-1);
		});
		child.on("close", (code: number | null) => finish(code ?? -1));
	});
}

export type ServiceInstallDecision =
	| { kind: "install" }
	| { kind: "already"; supervisor: string; serviceName: string | null }
	| { kind: "terminal"; command: string }

	| { kind: "foreign" };

export function decideServiceInstall(input: {
	mode: "external" | "local";
	supervisor: string | null;
	serviceName?: string | null;
	platform: NodeJS.Platform;
}): ServiceInstallDecision {
	if (input.mode === "external" && input.supervisor)
		return { kind: "already", supervisor: input.supervisor, serviceName: input.serviceName ?? null };

	if (input.platform === "linux") return { kind: "terminal", command: "pi-web-ui server install" };
	if (input.mode === "external") return { kind: "foreign" };
	return { kind: "install" };
}

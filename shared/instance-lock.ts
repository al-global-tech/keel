import { spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";

export interface KernelLockHolder {
	pid: number;
	port: number | null;
	version: string;
	cwd: string;
	startedAt: number;
}

export type KernelLockResult =
	| { state: "held"; path: string }
	| { state: "disabled"; path: string; reason: "env" }
	| { state: "denied"; path: string; holder: KernelLockHolder | null };

export type ProcessIdentityVerdict = "self" | "other" | "unknown";

export interface AcquireKernelLockOptions {
	dataDir: string;
	pid?: number;
	port?: number | null;
	version?: string;
	cwd?: string;
	now?: number;
	env?: NodeJS.ProcessEnv;
	isAlive?: (pid: number) => boolean;

	identityProbe?: (pid: number, startedAt: number) => ProcessIdentityVerdict;
}

export const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const WIN_KERNEL_IMAGE_RE = /^(node|pwsh|powershell)\.exe$/i;
const WIN_PORT_GRACE_MS = 60 * 1000;

const PID_REUSE_TOLERANCE_MS = 60 * 1000;

function winProcessImage(pid: number): string | null {
	try {
		const res = spawnSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], {
			windowsHide: true,
			encoding: "utf8",
			timeout: 2000,
		});
		if (res.status !== 0) return null;
		const line = (res.stdout ?? "").split(/\r?\n/).find((l) => l.trim());
		if (!line) return null;
		return (line.match(/^"([^"]+)"/) ?? [])[1] ?? null;
	} catch {
		return null;
	}
}

function winPortListening(port: number): boolean | null {
	try {
		const res = spawnSync("netstat", ["-ano", "-p", "TCP"], {
			windowsHide: true,
			encoding: "utf8",
			timeout: 2000,
		});
		if (res.status !== 0) return null;
		const re = new RegExp(`:${port}\\s+.*LISTENING`, "i");
		return (res.stdout ?? "").split(/\r?\n/).some((line) => re.test(line));
	} catch {
		return null;
	}
}

type ProcReadResult = number | "gone" | "denied" | "unknown";

export function classifyProcError(code: string | undefined): "gone" | "denied" | "unknown" {
	if (code === "ENOENT") return "gone";
	if (code === "EACCES" || code === "EPERM") return "denied";
	return "unknown";
}

function readUptimeMs(procRoot: string): number | null {
	try {
		const seconds = Number(readFileSync(join(procRoot, "uptime"), "utf8").trim().split(/\s+/)[0]);
		return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
	} catch {
		return null;
	}
}

function readProcessStartMs(pid: number, procRoot: string, now: number): ProcReadResult {
	let raw: string;
	try {
		raw = readFileSync(join(procRoot, String(pid), "stat"), "utf8");
	} catch (error) {
		return classifyProcError((error as NodeJS.ErrnoException)?.code);
	}
	const uptimeMs = readUptimeMs(procRoot);
	if (uptimeMs === null) return "unknown";

	const close = raw.lastIndexOf(")");
	if (close < 0) return "unknown";
	const ticks = Number(
		raw
			.slice(close + 1)
			.trim()
			.split(/\s+/)[19],
	);
	if (!Number.isFinite(ticks) || ticks < 0) return "unknown";
	return now - uptimeMs + ticks * 10;
}

export function linuxIdentityVerdict(
	pid: number,
	startedAt: number,
	procRoot = "/proc",
	now = Date.now(),
): ProcessIdentityVerdict {
	const start = readProcessStartMs(pid, procRoot, now);
	if (start === "gone") return "other";
	if (typeof start === "number") {
		if (startedAt > 0 && start > startedAt + PID_REUSE_TOLERANCE_MS) return "other";
		return "self";
	}
	const uptimeMs = readUptimeMs(procRoot);
	if (startedAt > 0 && uptimeMs !== null && startedAt < now - uptimeMs) return "other";
	return "unknown";
}

export function probeKernelProcess(pid: number, startedAt = 0): ProcessIdentityVerdict {
	if (!Number.isInteger(pid) || pid <= 0) return "other";
	if (process.platform !== "linux" && process.platform !== "android") return "unknown";
	return linuxIdentityVerdict(pid, startedAt);
}

function holderStillAlive(
	holder: KernelLockHolder | null,
	isAlive: (pid: number) => boolean,
	now: number,
	customProbe: boolean,
	identityProbe: (pid: number, startedAt: number) => ProcessIdentityVerdict,
): boolean {
	if (!holder || !isAlive(holder.pid)) return false;
	if (holder.startedAt > 0 && now - holder.startedAt > STALE_AFTER_MS) return false;
	if (customProbe) return true;
	if (process.platform !== "win32") return identityProbe(holder.pid, holder.startedAt) !== "other";
	const image = winProcessImage(holder.pid);
	if (image && !WIN_KERNEL_IMAGE_RE.test(image)) return false;
	if (holder.port && holder.port > 0 && holder.startedAt > 0 && now - holder.startedAt > WIN_PORT_GRACE_MS) {
		if (winPortListening(holder.port) === false) return false;
	}
	return true;
}

export function kernelLockPath(dataDir: string): string {
	return join(dataDir, "kernel.lock");
}

export function isProcessAlive(pid: number): boolean {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {

		return (error as NodeJS.ErrnoException)?.code === "EPERM";
	}
}

export function readKernelLock(dataDir: string): KernelLockHolder | null {
	try {
		const raw = JSON.parse(readFileSync(kernelLockPath(dataDir), "utf8")) as Partial<KernelLockHolder>;
		if (typeof raw?.pid !== "number") return null;
		return {
			pid: raw.pid,
			port: typeof raw.port === "number" ? raw.port : null,
			version: typeof raw.version === "string" ? raw.version : "",
			cwd: typeof raw.cwd === "string" ? raw.cwd : "",
			startedAt: typeof raw.startedAt === "number" ? raw.startedAt : 0,
		};
	} catch {
		return null;
	}
}

function tryCreate(path: string, payload: string): boolean {
	let fd: number | undefined;
	try {
		fd = openSync(path, "wx");
		writeSync(fd, payload);
		return true;
	} catch {
		return false;
	} finally {
		if (fd !== undefined) {
			try {
				closeSync(fd);
			} catch {}
		}
	}
}

export function acquireKernelLock(options: AcquireKernelLockOptions): KernelLockResult {
	const path = kernelLockPath(options.dataDir);
	const env = options.env ?? process.env;
	if (/^(1|true|yes)$/i.test(env.KEEL_ALLOW_MULTI_INSTANCE ?? "")) {
		return { state: "disabled", path, reason: "env" };
	}
	const pid = options.pid ?? process.pid;
	const now = options.now ?? Date.now();
	const isAlive = options.isAlive ?? isProcessAlive;
	const payload = `${JSON.stringify(
		{
			pid,
			port: options.port ?? null,
			version: options.version ?? "",
			cwd: options.cwd ?? "",
			startedAt: now,
		},
		null,
		0,
	)}\n`;

	if (tryCreate(path, payload)) return { state: "held", path };

	const holder = readKernelLock(options.dataDir);
	const stale = !holderStillAlive(
		holder,
		isAlive,
		now,
		options.isAlive !== undefined,
		options.identityProbe ?? probeKernelProcess,
	);
	if (!stale) return { state: "denied", path, holder };
	try {
		unlinkSync(path);
	} catch {}
	if (tryCreate(path, payload)) return { state: "held", path };

	return { state: "denied", path, holder: readKernelLock(options.dataDir) };
}

export function releaseKernelLock(dataDir: string, pid: number = process.pid): void {
	const holder = readKernelLock(dataDir);
	if (holder && holder.pid !== pid) return;
	try {
		unlinkSync(kernelLockPath(dataDir));
	} catch {}
}

async function probeKernelHealth(baseUrl: string, timeoutMs: number): Promise<boolean> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetch(`${baseUrl}/api/health`, { signal: controller.signal });
		if (!response.ok) return false;
		const body = (await response.json()) as { ok?: unknown };
		return body?.ok === true;
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}

export interface RunningKernel {
	holder: KernelLockHolder;
	url: string | null;
}

export interface FindRunningKernelOptions {
	now?: number;
	isAlive?: (pid: number) => boolean;
	identityProbe?: (pid: number, startedAt: number) => ProcessIdentityVerdict;

	timeoutMs?: number;

	probeHealth?: (url: string) => Promise<boolean>;
}

export async function findRunningKernel(
	dataDir: string,
	options: FindRunningKernelOptions = {},
): Promise<RunningKernel | null> {
	const holder = readKernelLock(dataDir);

	if (!holder || holder.pid === process.pid) return null;
	const alive = holderStillAlive(
		holder,
		options.isAlive ?? isProcessAlive,
		options.now ?? Date.now(),
		options.isAlive !== undefined,
		options.identityProbe ?? probeKernelProcess,
	);
	if (!alive) return null;
	if (!holder.port || holder.port <= 0) return { holder, url: null };
	const url = `http://127.0.0.1:${holder.port}`;
	const reachable = await (
		options.probeHealth ?? ((target: string) => probeKernelHealth(target, options.timeoutMs ?? 1500))
	)(url);
	return { holder, url: reachable ? url : null };
}

export function formatLockDenied(holder: KernelLockHolder | null, path: string): string[] {
	const who = holder
		? `pid ${holder.pid}${holder.port ? ` · 端口 ${holder.port}` : ""}${holder.version ? ` · v${holder.version}` : ""}`
		: "未知进程";
	const url = holder?.port && holder.port > 0 ? `http://127.0.0.1:${holder.port}` : null;
	return [
		`  数据目录已被另一个内核占用：${path}`,
		`  Another kernel already holds this data directory (${who}).`,
		"  一个数据目录只能有一个内核（避免会话/插件/定时任务双写）。",
		"  One kernel per data directory. Stop the other one, pick another --data-dir,",
		"  or set KEEL_ALLOW_MULTI_INSTANCE=1 to override.",
		...(url ? [`  直接用它：${url}`, `  Use the running one instead: ${url}`] : []),
		"  停掉它：keel stop · 另起一份：keel --data-dir <目录>（端口用 --port）",
		"  Stop it: keel stop · Start a separate one: keel --data-dir <dir> (add --port if needed)",
	];
}

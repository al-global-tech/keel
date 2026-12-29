// AUTO-GENERATED FILE — 不要手改。
// 来源：shared/instance-lock.ts（npm run build:server 编译产物整份搬运）
// 重新生成：npm run gen:bin-mirrors（npm run build:server 末尾也会跑）
// 守卫：tests/unit/bin-mirror.test.ts 与 dist/shared/instance-lock.js 逐字节比对，漂移即红。
import { spawnSync } from "node:child_process";
import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
export const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const WIN_KERNEL_IMAGE_RE = /^(node|pwsh|powershell)\.exe$/i;
const WIN_PORT_GRACE_MS = 60 * 1000;
const PID_REUSE_TOLERANCE_MS = 60 * 1000;
function winProcessImage(pid) {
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
function winPortListening(port) {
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
export function classifyProcError(code) {
	if (code === "ENOENT") return "gone";
	if (code === "EACCES" || code === "EPERM") return "denied";
	return "unknown";
}
function readUptimeMs(procRoot) {
	try {
		const seconds = Number(readFileSync(join(procRoot, "uptime"), "utf8").trim().split(/\s+/)[0]);
		return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
	} catch {
		return null;
	}
}
function readProcessStartMs(pid, procRoot, now) {
	let raw;
	try {
		raw = readFileSync(join(procRoot, String(pid), "stat"), "utf8");
	} catch (error) {
		return classifyProcError(error?.code);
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
export function linuxIdentityVerdict(pid, startedAt, procRoot = "/proc", now = Date.now()) {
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
export function probeKernelProcess(pid, startedAt = 0) {
	if (!Number.isInteger(pid) || pid <= 0) return "other";
	if (process.platform !== "linux" && process.platform !== "android") return "unknown";
	return linuxIdentityVerdict(pid, startedAt);
}
function holderStillAlive(holder, isAlive, now, customProbe, identityProbe) {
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
export function kernelLockPath(dataDir) {
	return join(dataDir, "kernel.lock");
}
export function isProcessAlive(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error?.code === "EPERM";
	}
}
export function readKernelLock(dataDir) {
	try {
		const raw = JSON.parse(readFileSync(kernelLockPath(dataDir), "utf8"));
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
function tryCreate(path, payload) {
	let fd;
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
export function acquireKernelLock(options) {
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
export function releaseKernelLock(dataDir, pid = process.pid) {
	const holder = readKernelLock(dataDir);
	if (holder && holder.pid !== pid) return;
	try {
		unlinkSync(kernelLockPath(dataDir));
	} catch {}
}
async function probeKernelHealth(baseUrl, timeoutMs) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetch(`${baseUrl}/api/health`, { signal: controller.signal });
		if (!response.ok) return false;
		const body = await response.json();
		return body?.ok === true;
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}
export async function findRunningKernel(dataDir, options = {}) {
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
	const reachable = await (options.probeHealth ?? ((target) => probeKernelHealth(target, options.timeoutMs ?? 1500)))(
		url,
	);
	return { holder, url: reachable ? url : null };
}
export function formatLockDenied(holder, path) {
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

import { closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { openVersionedDoc } from "../core/runtime/versioned-doc.js";
import { normalizeReason, normalizeStatus, type BgTaskSnapshot } from "./types.js";

const READ_WINDOW = 256 * 1024;

export const ORPHAN_OUTPUT_GRACE_MS = 5_000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function taskPaths(dir: string, id: string): { metadataPath: string; outputPath: string } {
	const base = resolve(dir);
	return { metadataPath: join(base, `${id}.json`), outputPath: join(base, `${id}.output`) };
}

export function ensureTaskDir(dir: string): string {
	const base = resolve(dir);
	mkdirSync(base, { recursive: true });
	return base;
}

function str(value: unknown, max = 4096): string | undefined {
	return typeof value === "string" && value.length > 0 && value.length <= max ? value : undefined;
}

function num(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function parseTaskMetadata(raw: Record<string, unknown>): BgTaskSnapshot | null {
	const id = str(raw.id, 64);
	const status = normalizeStatus(raw.status);
	const command = str(raw.command, 64 * 1024);
	const outputPath = str(raw.outputPath, 4096);
	const metadataPath = str(raw.metadataPath, 4096);
	const startTime = num(raw.startTime);
	if (!id || !ID_RE.test(id) || !status || !command || !outputPath || !metadataPath) return null;
	if (startTime === undefined || startTime < 0) return null;
	const endTime = num(raw.endTime);
	const exitCode = raw.exitCode === null ? null : num(raw.exitCode);
	const signal = raw.signal === null ? null : str(raw.signal, 32);
	const pid = num(raw.pid);
	const origin = str(raw.origin, 128);
	const clientId = str(raw.clientId, 128);
	const error = str(raw.error, 8192);
	const timeoutSec = num(raw.timeoutSec);
	const bytesWritten = num(raw.bytesWritten);
	const notificationTimeoutSec = num(raw.notificationTimeoutSec);
	const reason = normalizeReason(raw.reason);
	return {
		id,
		name: str(raw.name, 512) ?? id,
		command,
		status,
		cwd: str(raw.cwd, 4096) ?? "",
		outputPath,
		metadataPath,
		startTime,
		...(endTime === undefined ? {} : { endTime }),
		...(exitCode === undefined ? {} : { exitCode }),
		...(signal === undefined ? {} : { signal }),
		...(pid === undefined ? {} : { pid }),
		...(origin === undefined ? {} : { origin }),
		...(clientId === undefined ? {} : { clientId }),
		...(error === undefined ? {} : { error }),
		...(raw.foreground === true ? { foreground: true } : {}),
		notified: raw.notified === true,
		bytesWritten: bytesWritten === undefined ? 0 : Math.max(0, Math.floor(bytesWritten)),
		timeoutSec: timeoutSec === undefined ? 0 : Math.max(0, Math.floor(timeoutSec)),
		...(notificationTimeoutSec === undefined
			? {}
			: { notificationTimeoutSec: Math.max(0, Math.floor(notificationTimeoutSec)) }),
		...(reason === undefined ? {} : { reason }),
	};
}

function serializeTaskMetadata(task: BgTaskSnapshot): Record<string, unknown> {
	return {
		version: 1,
		id: task.id,
		name: task.name,
		command: task.command,
		status: task.status,
		cwd: task.cwd,
		outputPath: task.outputPath,
		metadataPath: task.metadataPath,
		startTime: task.startTime,
		...(task.endTime === undefined ? {} : { endTime: task.endTime }),
		...(task.exitCode === undefined ? {} : { exitCode: task.exitCode }),
		...(task.signal === undefined ? {} : { signal: task.signal }),
		...(task.pid === undefined ? {} : { pid: task.pid }),
		...(task.origin === undefined ? {} : { origin: task.origin }),
		...(task.clientId === undefined ? {} : { clientId: task.clientId }),
		...(task.error === undefined ? {} : { error: task.error }),
		...(task.foreground === true ? { foreground: true } : {}),
		notified: task.notified,
		bytesWritten: task.bytesWritten,
		timeoutSec: task.timeoutSec,
		...(task.notificationTimeoutSec === undefined ? {} : { notificationTimeoutSec: task.notificationTimeoutSec }),
		...(task.reason === undefined ? {} : { reason: task.reason }),
	};
}

export async function writeTaskMetadata(task: BgTaskSnapshot): Promise<void> {
	const doc = openVersionedDoc<BgTaskSnapshot | null>({
		file: task.metadataPath,
		label: "bg-tasks",
		versions: [1],
		parse: parseTaskMetadata,
		serialize: (value) => serializeTaskMetadata(value as BgTaskSnapshot),
		empty: () => null,
	});
	await doc.write(task);
}

export function readTaskMetadata(metadataPath: string): BgTaskSnapshot | null {
	if (!existsSync(metadataPath)) return null;
	const doc = openVersionedDoc<BgTaskSnapshot | null>({
		file: metadataPath,
		label: "bg-tasks",
		versions: [1],
		parse: parseTaskMetadata,
		serialize: (value) => serializeTaskMetadata(value as BgTaskSnapshot),
		empty: () => null,
	});
	return doc.read();
}

export function listTaskMetadata(dir: string): BgTaskSnapshot[] {
	let names: string[];
	try {
		names = readdirSync(resolve(dir));
	} catch {
		return [];
	}
	const out: BgTaskSnapshot[] = [];
	for (const name of names) {
		if (!name.endsWith(".json")) continue;
		const id = name.slice(0, -".json".length);
		if (!ID_RE.test(id)) continue;
		try {
			const task = readTaskMetadata(join(resolve(dir), name));
			if (task) out.push(task);
		} catch {}
	}
	out.sort((a, b) => b.startTime - a.startTime || b.id.localeCompare(a.id));
	return out;
}

export function removeTaskFiles(dir: string, id: string): void {
	if (!ID_RE.test(id)) return;
	const { metadataPath, outputPath } = taskPaths(dir, id);
	for (const path of [metadataPath, outputPath]) {
		try {
			rmSync(path, { force: true });
		} catch {}
	}
}

export function readTailText(path: string, lines: number): string {
	if (lines <= 0 || !existsSync(path)) return "";
	let size: number;
	try {
		size = statSync(path).size;
	} catch {
		return "";
	}
	if (size === 0) return "";
	const window = Math.min(size, READ_WINDOW);
	const fd = openSync(path, "r");
	try {
		const buffer = Buffer.allocUnsafe(window);
		readSync(fd, buffer, 0, window, size - window);

		const text = buffer.toString("utf8");
		const body = size > window ? text.slice(text.indexOf("\n") + 1) : text;
		return body.split(/\r?\n/).slice(-lines).join("\n").trimEnd();
	} finally {
		closeSync(fd);
	}
}

export function readFromOffset(
	path: string,
	offset: number,
	maxBytes: number = READ_WINDOW,
): { text: string; next: number; pending: number } {
	if (!existsSync(path)) return { text: "", next: offset, pending: 0 };
	let size: number;
	try {
		size = statSync(path).size;
	} catch {
		return { text: "", next: offset, pending: 0 };
	}

	if (size <= offset) return { text: "", next: size, pending: 0 };
	const start = Math.max(0, Math.floor(offset));
	const window = Math.max(1, Math.min(READ_WINDOW, Math.floor(maxBytes) || READ_WINDOW));

	const hardEnd = Math.min(size, start + window + 4);
	const fd = openSync(path, "r");
	try {
		const buffer = Buffer.allocUnsafe(hardEnd - start);
		readSync(fd, buffer, 0, hardEnd - start, start);
		let cut = Math.min(window, hardEnd - start);

		if (hardEnd < size) {
			while (cut > 0 && (buffer[cut] & 0xc0) === 0x80) cut--;
		}
		const end = start + cut;
		return { text: buffer.subarray(0, cut).toString("utf8"), next: end, pending: size - end };
	} finally {
		closeSync(fd);
	}
}

export function sweepOrphanOutputs(dir: string, opts: { staleBefore?: number } = {}): string[] {
	const base = resolve(dir);
	let names: string[];
	try {
		names = readdirSync(base);
	} catch {
		return [];
	}
	const withMetadata = new Set<string>();
	const outputs: string[] = [];
	for (const name of names) {
		if (name.endsWith(".json")) {
			withMetadata.add(name.slice(0, -".json".length));
			continue;
		}
		if (!name.endsWith(".output")) continue;
		const id = name.slice(0, -".output".length);
		if (ID_RE.test(id)) outputs.push(id);
	}
	const staleBefore = opts.staleBefore ?? Date.now();
	const removed: string[] = [];
	for (const id of outputs) {
		if (withMetadata.has(id)) continue;
		const { outputPath } = taskPaths(base, id);
		try {
			if (statSync(outputPath).mtimeMs > staleBefore) continue;
		} catch {
			continue;
		}
		try {
			rmSync(outputPath, { force: true });
			removed.push(id);
		} catch {}
	}
	return removed;
}

export function outputSize(path: string): number {
	try {
		return statSync(path).size;
	} catch {
		return 0;
	}
}

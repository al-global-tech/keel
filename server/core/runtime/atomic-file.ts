import {
	closeSync,
	constants,
	copyFileSync,
	fsyncSync,
	linkSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { copyFile, link, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export interface AtomicWriteOptions {
	mode?: number;
	fsync?: boolean;
}

export const TRANSIENT_FS_CODES = ["EPERM", "EACCES", "EBUSY"] as const;

export const ATOMIC_RETRY_DELAY_MS = [20, 60, 150, 400] as const;

export function isTransientFsCode(code: string | undefined | null): boolean {
	return typeof code === "string" && (TRANSIENT_FS_CODES as readonly string[]).includes(code);
}

export const LINK_UNSUPPORTED_CODES = [
	"EPERM",
	"EACCES",
	"ENOTSUP",
	"EOPNOTSUPP",
	"ENOSYS",
	"EXDEV",
	"EMLINK",
] as const;

export function isLinkUnsupportedCode(code: string | undefined | null): boolean {
	return typeof code === "string" && (LINK_UNSUPPORTED_CODES as readonly string[]).includes(code);
}

export type ExclusivePublishMode = "link" | "copy";

export function publishFileExclusiveSync(temp: string, dest: string): ExclusivePublishMode {
	try {
		linkSync(temp, dest);
		return "link";
	} catch (error) {
		if (!isLinkUnsupportedCode((error as NodeJS.ErrnoException).code)) throw error;
	}
	copyFileSync(temp, dest, constants.COPYFILE_EXCL);
	return "copy";
}

export async function publishFileExclusive(temp: string, dest: string): Promise<ExclusivePublishMode> {
	try {
		await link(temp, dest);
		return "link";
	} catch (error) {
		if (!isLinkUnsupportedCode((error as NodeJS.ErrnoException).code)) throw error;
	}
	await copyFile(temp, dest, constants.COPYFILE_EXCL);
	return "copy";
}

function sleepSync(ms: number): void {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function writeAtomicSync(
	file: string,
	data: string | NodeJS.ArrayBufferView,
	options: AtomicWriteOptions = {},
): void {
	const dir = dirname(file);
	mkdirSync(dir, { recursive: true });
	const suffix = `${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`;
	const tmp = `${file}.${suffix}`;
	try {
		if (options.mode !== undefined || options.fsync) {
			let mode = options.mode;
			if (mode !== undefined) {
				try {
					mode = statSync(file).mode & 0o777;
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
				}
			}
			const fd = openSync(tmp, "wx", mode);
			try {
				writeFileSync(fd, data);
				if (options.fsync) fsyncSync(fd);
			} finally {
				closeSync(fd);
			}
		} else {
			writeFileSync(tmp, data);
		}
		for (let attempt = 0; ; attempt++) {
			try {
				renameSync(tmp, file);
				break;
			} catch (error) {
				const attemptDelay = ATOMIC_RETRY_DELAY_MS[attempt];
				if (attemptDelay === undefined || !isTransientFsCode((error as NodeJS.ErrnoException).code)) throw error;
				sleepSync(attemptDelay);
			}
		}
	} finally {
		try {
			rmSync(tmp, { force: true });
		} catch {}
	}
}

export async function commitAtomic(tmp: string, file: string): Promise<void> {
	for (let attempt = 0; ; attempt++) {
		try {
			await rename(tmp, file);
			return;
		} catch (error) {
			const attemptDelay = ATOMIC_RETRY_DELAY_MS[attempt];
			if (attemptDelay === undefined || !isTransientFsCode((error as NodeJS.ErrnoException).code)) throw error;
			await delay(attemptDelay);
		}
	}
}

export async function writeAtomic(
	file: string,
	data: string | NodeJS.ArrayBufferView,
	options: AtomicWriteOptions = {},
): Promise<void> {
	await mkdir(dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`;
	try {
		const handle = await open(tmp, "wx", options.mode ?? 0o666);
		try {
			await handle.writeFile(data);
			if (options.fsync) await handle.sync();
		} finally {
			await handle.close();
		}
		await commitAtomic(tmp, file);
	} finally {
		await rm(tmp, { force: true }).catch(() => {});
	}
}

export function readFileSyncRetry(file: string, encoding: BufferEncoding = "utf8"): string {
	for (let attempt = 0; ; attempt++) {
		try {
			return readFileSync(file, encoding);
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			const attemptDelay = ATOMIC_RETRY_DELAY_MS[attempt];
			if (code === "ENOENT" || attemptDelay === undefined || !isTransientFsCode(code)) throw error;
			sleepSync(attemptDelay);
		}
	}
}

async function readWithRetry(file: string, encoding?: BufferEncoding): Promise<string | Buffer> {
	for (let attempt = 0; ; attempt++) {
		try {
			return await readFile(file, encoding ?? null);
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			const attemptDelay = ATOMIC_RETRY_DELAY_MS[attempt];
			if (code === "ENOENT" || attemptDelay === undefined || !isTransientFsCode(code)) throw error;
			await delay(attemptDelay);
		}
	}
}

export async function readFileRetry(file: string, encoding: BufferEncoding = "utf8"): Promise<string> {
	return (await readWithRetry(file, encoding)) as string;
}

export async function readFileBufferRetry(file: string): Promise<Buffer> {
	return (await readWithRetry(file)) as Buffer;
}

export function writeAtomicPortableSync(
	fs: Pick<
		typeof import("node:fs"),
		"openSync" | "writeFileSync" | "fsyncSync" | "closeSync" | "renameSync" | "rmSync" | "mkdirSync"
	>,
	file: string,
	data: string,
	nonce: string,
	mode = 0o600,
	fsync = false,
): void {
	if (!nonce || nonce.length > 128 || !/^[A-Za-z0-9_.-]+$/.test(nonce)) throw new Error("Invalid atomic-write nonce");
	const sleep = (ms: number) => {
		try {
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
		} catch {}
	};
	const retryDelays = [20, 60, 150, 400];
	const transient = ["EPERM", "EACCES", "EBUSY"];
	const sep = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"));
	if (sep > 0) fs.mkdirSync(file.slice(0, sep), { recursive: true });
	const temporary = `${file}.${nonce}.tmp`;
	try {
		const descriptor = fs.openSync(temporary, "wx", mode);
		try {
			fs.writeFileSync(descriptor, data, "utf8");
			if (fsync) fs.fsyncSync(descriptor);
		} finally {
			fs.closeSync(descriptor);
		}
		for (let attempt = 0; ; attempt++) {
			try {
				fs.renameSync(temporary, file);
				break;
			} catch (error) {
				const code = (error as NodeJS.ErrnoException).code;
				const attemptDelay = retryDelays[attempt];
				if (attemptDelay === undefined || !transient.includes(code ?? "")) throw error;
				sleep(attemptDelay);
			}
		}
	} finally {
		try {
			fs.rmSync(temporary, { force: true });
		} catch {}
	}
}

export function readFileSyncRetryPortableSync(
	fs: Pick<typeof import("node:fs"), "readFileSync">,
	file: string,
	encoding: BufferEncoding = "utf8",
): string {
	const sleep = (ms: number) => {
		try {
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
		} catch {}
	};
	const retryDelays = [20, 60, 150, 400];
	const transient = ["EPERM", "EACCES", "EBUSY"];
	for (let attempt = 0; ; attempt++) {
		try {
			return fs.readFileSync(file, encoding) as string;
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			const attemptDelay = retryDelays[attempt];
			if (code === "ENOENT" || attemptDelay === undefined || !transient.includes(code ?? "")) throw error;
			sleep(attemptDelay);
		}
	}
}

export function portableAtomicWriteSyncSource(): string {
	return `const writeAtomicPortable = (${writeAtomicPortableSync.toString()});`;
}

export function portableAtomicReadSyncSource(): string {
	return `const readFileSyncRetryPortable = (${readFileSyncRetryPortableSync.toString()});`;
}

export function writeJsonAtomicSync(file: string, data: unknown, indent: number | string = 2): void {
	const text = JSON.stringify(data, null, indent) + "\n";
	writeAtomicSync(file, text);
}

export async function writeJsonAtomic(file: string, data: unknown, indent: number | string = 2): Promise<void> {
	await writeAtomic(file, JSON.stringify(data, null, indent) + "\n");
}

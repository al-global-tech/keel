import { existsSync, renameSync } from "node:fs";
import { basename } from "node:path";
import { readFileSyncRetry, writeJsonAtomic } from "./atomic-file.js";

export type DocState = "absent" | "ready" | "foreign" | "damaged";

const REPORT_LIMIT = 32;

export interface StorageIssue {

	file: string;
	label: string;
	state: "foreign" | "damaged";
	reason: string;
	foundVersion?: unknown;
	at: number;
}

const issues = new Map<string, StorageIssue>();
let rejectedWrites = 0;

function rememberIssue(issue: StorageIssue): void {
	const previous = issues.get(issue.file);
	if (previous && previous.state === issue.state && previous.reason === issue.reason) return;
	issues.delete(issue.file);
	issues.set(issue.file, issue);
	while (issues.size > REPORT_LIMIT) {
		const oldest = issues.keys().next();
		if (oldest.done) break;
		issues.delete(oldest.value);
	}
	console.error(`[storage] ${issue.label} ${issue.file}：${issue.reason}`);
}

export function noteStorageIssue(input: Omit<StorageIssue, "at">): void {
	rememberIssue({ ...input, at: Date.now() });
}

export function forgetStorageIssue(file: string): void {
	issues.delete(file);
}

export function storageIntegritySnapshot(): {
	blocked: Array<{
		file: string;
		label: string;
		state: "foreign" | "damaged";
		reason: string;
		foundVersion?: unknown;
		at: number;
	}>;
	rejectedWrites: number;
} {
	return {
		blocked: [...issues.values()].map((issue) => ({
			file: basename(issue.file),
			label: issue.label,
			state: issue.state,
			reason: issue.reason,
			...(issue.foundVersion === undefined ? {} : { foundVersion: issue.foundVersion }),
			at: issue.at,
		})),
		rejectedWrites,
	};
}

export function resetStorageIntegrityForTests(): void {
	issues.clear();
	rejectedWrites = 0;
}

export class StorageBlockedError extends Error {
	readonly code = "STORAGE_BLOCKED";
	readonly state: DocState;
	readonly reason: string;
	constructor(file: string, state: DocState, reason: string) {
		super(`${basename(file)} 无法使用（${reason}），本次运行拒绝写入以免覆盖原文件`);
		this.name = "StorageBlockedError";
		this.state = state;
		this.reason = reason;
	}
}

export interface VersionedDocOptions<T> {
	file: string;

	label: string;

	versions: readonly number[];

	versionKey?: string;

	parse(value: Record<string, unknown>): T | null;

	serialize(value: T): Record<string, unknown>;

	empty(): T;

	quarantineDamaged?: boolean;
}

export interface VersionedDoc<T> {
	readonly file: string;
	readonly label: string;

	readonly state: DocState;

	read(): T;

	assertWritable(): T;

	readonly blockedReason: string;

	write(value: T): Promise<void>;
}

function quarantine(file: string): string | null {
	const target = `${file}.corrupt-${Date.now()}`;
	try {
		renameSync(file, target);
		return target;
	} catch {
		return null;
	}
}

export function openVersionedDoc<T>(options: VersionedDocOptions<T>): VersionedDoc<T> {
	const versionKey = options.versionKey ?? "version";
	const primaryVersion = options.versions[0] ?? 1;
	let state: DocState = "absent";
	let blockedReason = "";

	const block = (next: "foreign" | "damaged", reason: string, foundVersion?: unknown): void => {
		state = next;
		blockedReason = reason;
		rememberIssue({ file: options.file, label: options.label, state: next, reason, foundVersion, at: Date.now() });
	};

	const resetOrBlock = (reason: string): void => {
		const moved = options.quarantineDamaged === false ? null : quarantine(options.file);
		if (!moved) {
			block("damaged", reason);
			return;
		}
		console.error(`[storage] ${options.label} ${options.file} ${reason}，已改名留存到 ${moved}，本次按空库启动`);
		state = "absent";
		forgetStorageIssue(options.file);
	};

	const inspect = (): T => {
		if (!existsSync(options.file)) {
			state = "absent";
			forgetStorageIssue(options.file);
			return options.empty();
		}
		let raw: string;
		try {
			raw = readFileSyncRetry(options.file);
		} catch (error) {

			if ((error as NodeJS.ErrnoException).code === "ENOENT") {
				state = "absent";
				forgetStorageIssue(options.file);
				return options.empty();
			}
			block("damaged", `读取失败：${String((error as Error)?.message ?? error)}`);
			return options.empty();
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			resetOrBlock("不是合法 JSON");
			return options.empty();
		}
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			resetOrBlock("顶层不是对象");
			return options.empty();
		}
		const document = parsed as Record<string, unknown>;
		const found = document[versionKey];
		if (typeof found !== "number" || !options.versions.includes(found)) {
			block(
				"foreign",
				`版本不认识（读到 ${String(found)}，支持 ${options.versions.join(" / ")}）；原文件保持原样，本次只读`,
				found,
			);
			return options.empty();
		}
		const value = options.parse(document);
		if (value === null) {
			block("foreign", `版本 ${found} 对得上但形状不认识；原文件保持原样，本次只读`, found);
			return options.empty();
		}
		state = "ready";
		forgetStorageIssue(options.file);
		return value;
	};

	return {
		file: options.file,
		label: options.label,
		get state() {
			return state;
		},
		get blockedReason() {
			return blockedReason;
		},
		read: inspect,
		assertWritable(): T {
			const value = inspect();
			if (state === "foreign" || state === "damaged") throw new StorageBlockedError(options.file, state, blockedReason);
			return value;
		},
		async write(value: T): Promise<void> {

			inspect();
			if (state === "foreign" || state === "damaged") {
				rejectedWrites += 1;
				throw new StorageBlockedError(options.file, state, blockedReason);
			}
			await writeJsonAtomic(options.file, { ...options.serialize(value), [versionKey]: primaryVersion });
			state = "ready";
			forgetStorageIssue(options.file);
		},
	};
}

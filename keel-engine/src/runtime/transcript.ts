import { appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { CoreMessage } from "../transport/types.js";
import { projectMessages } from "./replay.js";
import { systemClock, systemIds, type Clock, type IdFactory } from "./clock.js";
import {
	TRANSCRIPT_SCHEMA_VERSION,
	isSupportedTranscriptHeader,
	type TranscriptCompactionEntry,
	type TranscriptCustomEntry,
	type TranscriptHeader,
	type TranscriptMessageEntry as SchemaMessageEntry,
} from "../../../server/core/contracts/transcript-schema.js";

export {
	TRANSCRIPT_SCHEMA_VERSION,
	isSupportedTranscriptHeader,
	type TranscriptCompactionEntry,
	type TranscriptCustomEntry,
	type TranscriptHeader,
};

export interface TranscriptIoOptions {
	readonly clock?: Clock;
	readonly ids?: IdFactory;
}

function resolveIo(options: TranscriptIoOptions): { clock: Clock; ids: IdFactory } {
	return { clock: options.clock ?? systemClock, ids: options.ids ?? systemIds };
}

export type TranscriptMessageEntry = SchemaMessageEntry<CoreMessage>;
export type TranscriptEntry = TranscriptMessageEntry | TranscriptCompactionEntry | TranscriptCustomEntry;

export class UnsupportedTranscriptVersionError extends Error {
	readonly code = "unsupported_transcript_version";
	readonly foundVersion: unknown;

	constructor(filePath: string, foundVersion: unknown) {
		super(
			`Unsupported transcript schemaVersion (${String(foundVersion)}) in "${filePath}"; expected ${TRANSCRIPT_SCHEMA_VERSION} (fail-closed)`,
		);
		this.name = "UnsupportedTranscriptVersionError";
		this.foundVersion = foundVersion;
	}
}

export class TranscriptHeldError extends Error {
	readonly code = "transcript_held";
	readonly filePath: string;
	readonly owner: string;

	constructor(filePath: string, owner: string) {
		super(`Transcript "${filePath}" is already held by owner "${owner}"`);
		this.name = "TranscriptHeldError";
		this.owner = owner;
		this.filePath = filePath;
	}
}

export interface TranscriptLease {
	readonly filePath: string;
	readonly owner: string;
	transfer(newOwner: string): TranscriptLease;
	release(): void;
}

export class TranscriptLeaseRegistry {
	private readonly holders = new Map<string, string>();

	ownerOf(filePath: string): string | undefined {
		return this.holders.get(resolve(filePath));
	}

	claim(filePath: string, owner: string): TranscriptLease {
		const key = resolve(filePath);
		const existing = this.holders.get(key);
		if (existing && existing !== owner) {
			throw new TranscriptHeldError(key, existing);
		}
		this.holders.set(key, owner);

		let released = false;
		const makeLease = (currentOwner: string): TranscriptLease => ({
			filePath: key,
			owner: currentOwner,
			transfer: (newOwner: string) => {
				if (released || this.holders.get(key) !== currentOwner) {
					throw new TranscriptHeldError(key, this.holders.get(key) ?? "<released>");
				}
				this.holders.set(key, newOwner);
				released = true;
				return makeLease(newOwner);
			},
			release: () => {
				if (released) return;
				released = true;
				if (this.holders.get(key) === currentOwner) {
					this.holders.delete(key);
				}
			},
		});
		return makeLease(owner);
	}
}

function serializeLine(obj: TranscriptHeader | TranscriptEntry): string {
	return `${JSON.stringify(obj)}\n`;
}

function parseHeader(rawLine: string, filePath: string): TranscriptHeader {
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawLine);
	} catch {
		throw new UnsupportedTranscriptVersionError(filePath, "corrupt-header");
	}
	if (!parsed || typeof parsed !== "object") {
		throw new UnsupportedTranscriptVersionError(filePath, "invalid-header");
	}
	const rec = parsed as Record<string, unknown>;
	if (rec.type !== "header" || rec.schemaVersion !== TRANSCRIPT_SCHEMA_VERSION || typeof rec.sessionId !== "string") {
		throw new UnsupportedTranscriptVersionError(filePath, rec.schemaVersion);
	}
	return parsed as TranscriptHeader;
}

export interface TranscriptStore {
	readonly sessionId: string;
	getEntries(): readonly TranscriptEntry[];
	getBranchPath(targetLeafId?: string | null): TranscriptEntry[];
	getActiveMessages(): CoreMessage[];
	appendMessage(message: CoreMessage): Promise<TranscriptMessageEntry>;
	appendCompaction(summary: string, keepFromId: string | null): Promise<TranscriptCompactionEntry>;
	appendCustom(customType: string, data: unknown): Promise<TranscriptCustomEntry>;

	fork?(leafId: string, targetFile: string, options?: { readonly sessionId?: string }): Promise<TranscriptStore>;

	release?(): void;
}
export class Transcript implements TranscriptStore {
	private header: TranscriptHeader;
	private readonly entries: TranscriptEntry[] = [];
	private readonly byId = new Map<string, TranscriptEntry>();
	private leafId: string | null = null;
	private filePath: string | null;
	private lease: TranscriptLease | null;

	private readonly clock: Clock;
	private readonly ids: IdFactory;

	private constructor(
		header: TranscriptHeader,
		filePath: string | null,
		lease: TranscriptLease | null,
		io: { clock: Clock; ids: IdFactory },
	) {
		this.header = header;
		this.filePath = filePath;
		this.lease = lease;
		this.clock = io.clock;
		this.ids = io.ids;
	}

	static inMemory(options: TranscriptIoOptions & { sessionId?: string; cwd?: string } = {}): Transcript {
		const io = resolveIo(options);
		const header: TranscriptHeader = {
			type: "header",
			schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
			sessionId: options.sessionId ?? io.ids.next(),
			...(options.cwd ? { cwd: options.cwd } : {}),
			createdAt: io.clock.now(),
		};
		return new Transcript(header, null, null, io);
	}

	static async create(
		filePath: string,
		options: TranscriptIoOptions & {
			sessionId?: string;
			cwd?: string;
			parentSession?: string;
			leases?: TranscriptLeaseRegistry;
			owner?: string;
		} = {},
	): Promise<Transcript> {
		const abs = resolve(filePath);
		const io = resolveIo(options);

		const lease = options.leases ? options.leases.claim(abs, options.owner ?? io.ids.next()) : null;
		const header: TranscriptHeader = {
			type: "header",
			schemaVersion: TRANSCRIPT_SCHEMA_VERSION,
			sessionId: options.sessionId ?? io.ids.next(),
			...(options.cwd ? { cwd: options.cwd } : {}),
			...(options.parentSession ? { parentSession: options.parentSession } : {}),
			createdAt: io.clock.now(),
		};
		try {
			await mkdir(dirname(abs), { recursive: true });
			await writeFile(abs, serializeLine(header), "utf8");
			return new Transcript(header, abs, lease, io);
		} catch (error) {
			lease?.release();
			throw error;
		}
	}

	static async open(
		filePath: string,
		options: TranscriptIoOptions & { leases?: TranscriptLeaseRegistry; owner?: string } = {},
	): Promise<Transcript> {
		const abs = resolve(filePath);
		let exists = false;
		try {
			exists = (await stat(abs)).isFile();
		} catch {
			exists = false;
		}
		if (!exists) {
			throw new Error(`Transcript file does not exist (fail-closed): ${abs}`);
		}

		const raw = await readFile(abs, "utf8");
		const lines = raw
			.split(/\r?\n/)
			.map((l) => l.trim())
			.filter(Boolean);
		if (lines.length === 0) {
			throw new UnsupportedTranscriptVersionError(abs, "empty");
		}

		const header = parseHeader(lines[0]!, abs);

		const io = resolveIo(options);

		const lease = options.leases ? options.leases.claim(abs, options.owner ?? io.ids.next()) : null;

		const transcript = new Transcript(header, abs, lease, io);
		for (let i = 1; i < lines.length; i++) {
			const entry = JSON.parse(lines[i]!) as TranscriptEntry;
			transcript.entries.push(entry);
			transcript.byId.set(entry.id, entry);
			transcript.leafId = entry.id;
		}
		return transcript;
	}

	get sessionId(): string {
		return this.header.sessionId;
	}

	get path(): string | null {
		return this.filePath;
	}

	get currentLeafId(): string | null {
		return this.leafId;
	}

	getEntries(): readonly TranscriptEntry[] {
		return this.entries;
	}

	getBranchPath(targetLeafId: string | null = this.leafId): TranscriptEntry[] {
		const path: TranscriptEntry[] = [];
		const seen = new Set<string>();
		let curId = targetLeafId;
		while (curId) {
			if (seen.has(curId)) break;
			seen.add(curId);
			const entry = this.byId.get(curId);
			if (!entry) break;
			path.push(entry);
			curId = entry.parentId;
		}
		path.reverse();
		return path;
	}

	getActiveMessages(): CoreMessage[] {
		return projectMessages(this.getBranchPath());
	}

	async appendMessage(message: CoreMessage): Promise<TranscriptMessageEntry> {
		const entry: TranscriptMessageEntry = {
			type: "message",
			id: this.ids.next(),
			parentId: this.leafId,
			message,
			timestamp: message.timestamp,
		};
		await this.appendEntry(entry);
		return entry;
	}

	async appendCompaction(summary: string, keepFromId: string | null): Promise<TranscriptCompactionEntry> {
		const entry: TranscriptCompactionEntry = {
			type: "compaction",
			id: this.ids.next(),
			parentId: this.leafId,
			summary,
			keepFromId,
			timestamp: this.clock.now(),
		};
		await this.appendEntry(entry);
		return entry;
	}

	async appendCustom(customType: string, data: unknown): Promise<TranscriptCustomEntry> {
		const entry: TranscriptCustomEntry = {
			type: "custom",
			id: this.ids.next(),
			parentId: this.leafId,
			customType,
			data,
			timestamp: this.clock.now(),
		};
		await this.appendEntry(entry);
		return entry;
	}

	async persistTo(
		targetFile: string,
		options: { leases?: TranscriptLeaseRegistry; owner?: string } = {},
	): Promise<string> {
		if (this.filePath) {
			throw new Error(`Transcript is already persisted at "${this.filePath}"`);
		}
		const abs = resolve(targetFile);
		const lease = options.leases ? options.leases.claim(abs, options.owner ?? this.ids.next()) : null;
		const payload = serializeLine(this.header) + this.entries.map(serializeLine).join("");
		try {
			await mkdir(dirname(abs), { recursive: true });
			await writeFile(abs, payload, "utf8");
			this.filePath = abs;
			this.lease = lease;
			return abs;
		} catch (error) {
			lease?.release();
			throw error;
		}
	}

	async fork(
		leafId: string,
		targetFile: string,
		options: { leases?: TranscriptLeaseRegistry; owner?: string; sessionId?: string } = {},
	): Promise<Transcript> {
		if (!this.byId.has(leafId)) {
			throw new Error(`Cannot fork: leafId "${leafId}" not found in transcript`);
		}
		const branch = this.getBranchPath(leafId);
		if (branch.length === 0) {
			throw new Error(`Cannot fork: branch path for "${leafId}" is empty`);
		}
		const abs = resolve(targetFile);
		const lease = options.leases ? options.leases.claim(abs, options.owner ?? this.ids.next()) : null;
		const header: TranscriptHeader = {
			type: "header",
			schemaVersion: TRANSCRIPT_SCHEMA_VERSION,

			sessionId: options.sessionId ?? this.ids.next(),
			...(this.header.cwd ? { cwd: this.header.cwd } : {}),
			...(this.filePath ? { parentSession: this.filePath } : {}),
			createdAt: this.clock.now(),
		};
		const payload = serializeLine(header) + branch.map(serializeLine).join("");
		try {
			await mkdir(dirname(abs), { recursive: true });
			await writeFile(abs, payload, "utf8");
			const forked = new Transcript(header, abs, lease, { clock: this.clock, ids: this.ids });
			for (const entry of branch) {
				forked.entries.push(entry);
				forked.byId.set(entry.id, entry);
				forked.leafId = entry.id;
			}
			return forked;
		} catch (error) {
			lease?.release();
			throw error;
		}
	}

	release(): void {
		this.lease?.release();
		this.lease = null;
	}

	private async appendEntry(entry: TranscriptEntry): Promise<void> {
		if (this.filePath) {
			await appendFile(this.filePath, serializeLine(entry), "utf8");
		}
		this.entries.push(entry);
		this.byId.set(entry.id, entry);
		this.leafId = entry.id;
	}
}

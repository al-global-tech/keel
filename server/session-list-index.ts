import { createHash } from "node:crypto";
import { promises as fsPromises } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./atomic-file.js";
import { normalizePathKey } from "./client-state.js";
import { type SessionListInfo, type SessionListScanState, sessionListInfoFromScan } from "./session-list-scan.js";

interface StoredEntry {
	path: string;
	mtime: number;
	size: number;
	state: SessionListScanState;
}

interface StoredFileBody {
	v: number;
	dir: string;
	entries: Record<string, { mtime: number; size: number; state: SessionListScanState }>;
}

const INDEX_VERSION = 2;

const SAVE_DEBOUNCE_MS = 500;

const MAX_ENTRIES = 3000;

const MAX_BYTES = 4 * 1024 * 1024;
const OVERFLOW_ENTRIES = 1000;

const STALE_INDEX_MS = 30 * 24 * 60 * 60 * 1000;
const STALE_SWEEP_MAX = 20;

const MAX_PROJECT_INDEXES = 24;

const indexes = new Map<string, SessionListDiskIndex>();
let sweptIndexDir = false;

function sweepStaleIndexFiles(indexDir: string, keep: string): void {
	if (sweptIndexDir) return;
	sweptIndexDir = true;
	void (async () => {
		try {
			const names = await fsPromises.readdir(indexDir);
			const cutoff = Date.now() - STALE_INDEX_MS;
			let removed = 0;
			for (const name of names) {
				if (removed >= STALE_SWEEP_MAX) break;
				if (!name.endsWith(".json")) continue;
				const path = join(indexDir, name);
				if (path === keep) continue;
				try {
					const st = await fsPromises.stat(path);
					if (st.mtimeMs >= cutoff) continue;
					await fsPromises.rm(path, { force: true });
					removed++;
				} catch {}
			}
		} catch {}
	})();
}

export interface SessionFileStamp {
	path: string;
	mtime: number;
	size: number;
}

export interface IndexedSessionInfo {
	info: SessionListInfo;
	scan: SessionListScanState;
}

function isScanState(value: unknown): value is SessionListScanState {
	if (!value || typeof value !== "object") return false;
	const s = value as Record<string, unknown>;
	return (
		typeof s.offset === "number" &&
		typeof s.headSig === "string" &&
		typeof s.tailSig === "string" &&
		typeof s.id === "string" &&
		typeof s.cwd === "string" &&
		typeof s.headerTime === "number" &&
		typeof s.firstMessage === "string" &&
		typeof s.messageCount === "number" &&
		typeof s.lastActivityTime === "number" &&
		(s.name === undefined || typeof s.name === "string") &&
		(s.parentSessionPath === undefined || typeof s.parentSessionPath === "string") &&
		(s.nativeCli === undefined || (typeof s.nativeCli === "object" && s.nativeCli !== null)) &&
		(s.subagentLink === undefined || (typeof s.subagentLink === "object" && s.subagentLink !== null))
	);
}

export class SessionListDiskIndex {
	private readonly projectDir: string;
	private readonly file: string;

	private readonly entries = new Map<string, StoredEntry>();
	private loaded = false;
	private dirty = false;
	private timer: NodeJS.Timeout | null = null;

	private constructor(projectDir: string, file: string) {
		this.projectDir = projectDir;
		this.file = file;
	}

	static open(dataDir: string | undefined, projectDir: string): SessionListDiskIndex | undefined {
		const dir = (dataDir ?? "").trim();
		const proj = (projectDir ?? "").trim();
		if (!dir || !proj) return undefined;
		let file: string;
		let indexDir: string;
		try {
			const key = createHash("sha1").update(normalizePathKey(proj)).digest("hex").slice(0, 20);
			indexDir = join(dir, "cache", "session-list-index");
			file = join(indexDir, `${key}.json`);
		} catch {
			return undefined;
		}
		sweepStaleIndexFiles(indexDir, file);
		const hit = indexes.get(file);
		if (hit) {
			indexes.delete(file);
			indexes.set(file, hit);
			return hit;
		}
		const created = new SessionListDiskIndex(proj, file);
		indexes.set(file, created);
		while (indexes.size > MAX_PROJECT_INDEXES) {
			const oldest = indexes.keys().next();
			if (oldest.done || oldest.value === file) break;
			indexes.delete(oldest.value);
		}
		return created;
	}

	async ensureLoaded(): Promise<void> {
		if (this.loaded) return;
		this.loaded = true;
		let raw: string;
		try {
			raw = await fsPromises.readFile(this.file, "utf8");
		} catch {
			return;
		}
		let parsed: StoredFileBody | null = null;
		try {
			parsed = JSON.parse(raw) as StoredFileBody | null;
		} catch {
			return;
		}
		if (!parsed || parsed.v !== INDEX_VERSION || !parsed.entries) return;
		for (const [path, entry] of Object.entries(parsed.entries)) {
			if (!entry || typeof path !== "string") continue;
			if (typeof entry.mtime !== "number" || typeof entry.size !== "number") continue;
			if (!isScanState(entry.state) || !entry.state.id) continue;
			this.entries.set(normalizePathKey(path), {
				path,
				mtime: entry.mtime,
				size: entry.size,
				state: entry.state,
			});
		}
	}

	lookup(stamp: SessionFileStamp): IndexedSessionInfo | undefined {
		const key = normalizePathKey(stamp.path);
		const hit = this.entries.get(key);
		if (!hit || hit.mtime !== stamp.mtime || hit.size !== stamp.size) return undefined;
		const info = sessionListInfoFromScan(stamp.path, stamp.mtime, hit.state);
		if (!info || !info.id) return undefined;
		this.entries.delete(key);
		this.entries.set(key, hit);
		return { info, scan: hit.state };
	}

	previousScan(path: string): SessionListScanState | undefined {
		return this.entries.get(normalizePathKey(path))?.state;
	}

	remember(stamp: SessionFileStamp, state: SessionListScanState): void {
		if (!state.id) return;
		const key = normalizePathKey(stamp.path);
		this.entries.delete(key);
		this.entries.set(key, { path: stamp.path, mtime: stamp.mtime, size: stamp.size, state });
		this.dirty = true;
	}

	reconcile(present: ReadonlySet<string>, opts?: { prune?: boolean }): void {
		if (opts?.prune !== false) {
			const gone: string[] = [];
			for (const key of this.entries.keys()) if (!present.has(key)) gone.push(key);
			for (const key of gone) {
				this.entries.delete(key);
				this.dirty = true;
			}
		}
		this.scheduleSave();
	}

	private scheduleSave(): void {
		if (!this.dirty || this.timer) return;
		const timer = setTimeout(() => {
			if (this.timer === timer) this.timer = null;
			void this.flush();
		}, SAVE_DEBOUNCE_MS);
		timer.unref?.();
		this.timer = timer;
	}

	async flush(): Promise<void> {
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = null;
		}
		if (!this.dirty) return;
		this.dirty = false;
		const payload = this.serialize();
		if (payload === null) return;
		try {
			await writeAtomic(this.file, payload);
		} catch {

		}
	}

	private serialize(): string | null {
		const sorted = [...this.entries.values()].sort((a, b) => b.mtime - a.mtime);
		if (sorted.length === 0) return null;
		let keep = sorted.slice(0, MAX_ENTRIES);
		let text = this.toJson(keep);
		if (text.length > MAX_BYTES) {
			keep = sorted.slice(0, OVERFLOW_ENTRIES);
			text = this.toJson(keep);
		}
		return text;
	}

	private toJson(keep: StoredEntry[]): string {
		const entries: StoredFileBody["entries"] = {};
		for (const entry of keep) entries[entry.path] = { mtime: entry.mtime, size: entry.size, state: entry.state };
		const body: StoredFileBody = { v: INDEX_VERSION, dir: this.projectDir, entries };
		return `${JSON.stringify(body)}\n`;
	}
}

export function resetSessionListIndexCache(): void {
	indexes.clear();
}

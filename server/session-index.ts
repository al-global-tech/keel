import type { EngineId } from "../shared/protocol.js";
import { type SessionBadges, type SessionKey, sessionKeyId } from "../shared/session.js";
import { normalizePathKey } from "./core/runtime/projects-schema.js";
import { LineageIndex } from "./lineage.js";

export interface SessionRecord {
	key: SessionKey;
	project: string;
	title: string;
	firstMessage?: string;
	messageCount: number;

	modified: number;

	editedAt?: number;
	pinned?: boolean;

	parent?: SessionKey;
	depth?: number;
	badges?: SessionBadges;

	address?: string;

	persisted: boolean;

	ephemeral?: boolean;
}

export interface SessionSource {
	readonly engine: EngineId;

	fingerprint?(project: string): string | undefined;
	list(project: string): SessionRecord[];
}

export interface SessionIndexOptions {
	sources: readonly SessionSource[];
}

interface ProjectCache {
	fingerprint: string;
	records: SessionRecord[];
}

export function compareSessionRecords(a: SessionRecord, b: SessionRecord): number {
	const ta = a.editedAt ?? a.modified;
	const tb = b.editedAt ?? b.modified;
	if (ta !== tb) return tb - ta;
	return sessionKeyId(a.key).localeCompare(sessionKeyId(b.key));
}

export class SessionIndex {
	private readonly sources: readonly SessionSource[];
	private readonly cache = new Map<string, ProjectCache>();

	private readonly lastRecords = new Map<string, SessionRecord[]>();
	private readonly drafts = new Map<string, SessionRecord>();

	constructor(options: SessionIndexOptions) {
		this.sources = options.sources;
	}

	list(project: string): SessionRecord[] {
		const key = normalizePathKey(project);
		const byId = new Map<string, SessionRecord>();

		for (const record of this.diskRecords(project, key)) {
			const k = sessionKeyId(record.key);
			if (!byId.has(k)) byId.set(k, record);
		}

		for (const draft of this.drafts.values()) {
			if (normalizePathKey(draft.project) !== key) continue;
			byId.set(sessionKeyId(draft.key), draft);
		}
		return Array.from(byId.values()).sort(compareSessionRecords);
	}

	one(key: SessionKey, project?: string): SessionRecord | undefined {
		const id = sessionKeyId(key);
		const draft = this.drafts.get(id);
		if (draft) return draft;
		if (project !== undefined) return this.list(project).find((r) => sessionKeyId(r.key) === id);
		for (const cached of this.cache.values()) {
			const hit = cached.records.find((r) => sessionKeyId(r.key) === id);
			if (hit) return hit;
		}
		return undefined;
	}

	upsertDraft(record: SessionRecord): void {
		this.drafts.set(sessionKeyId(record.key), { ...record, persisted: false });
	}

	dropDraft(key: SessionKey): boolean {
		return this.drafts.delete(sessionKeyId(key));
	}

	records(): SessionRecord[] {
		const byId = new Map<string, SessionRecord>();
		for (const list of this.lastRecords.values()) {
			for (const record of list) byId.set(sessionKeyId(record.key), record);
		}
		for (const [id, draft] of this.drafts) byId.set(id, draft);
		return Array.from(byId.values());
	}

	lineage(): LineageIndex {
		const index = new LineageIndex();
		for (const record of this.records()) {
			if (record.parent) index.setEdge(record.key, record.parent, record.depth ?? 1);
		}
		return index;
	}

	invalidate(project?: string): void {
		if (project === undefined) {
			this.cache.clear();
			return;
		}
		this.cache.delete(normalizePathKey(project));
	}

	private diskRecords(project: string, key: string): SessionRecord[] {
		const fingerprint = this.fingerprintOf(project);
		if (fingerprint !== undefined) {
			const hit = this.cache.get(key);
			if (hit && hit.fingerprint === fingerprint) {
				this.lastRecords.set(key, hit.records);
				return hit.records;
			}
		}
		const records = this.scan(project);
		this.lastRecords.set(key, records);
		if (fingerprint !== undefined) this.cache.set(key, { fingerprint, records });
		return records;
	}

	private fingerprintOf(project: string): string | undefined {
		const parts: string[] = [];
		for (const source of this.sources) {
			if (!source.fingerprint) return undefined;
			parts.push(`${source.engine}=${source.fingerprint(project) ?? ""}`);
		}
		return parts.join("|");
	}

	private scan(project: string): SessionRecord[] {
		const out: SessionRecord[] = [];
		for (const source of this.sources) {
			for (const record of source.list(project)) {
				out.push({ ...record, project: record.project || project, persisted: true });
			}
		}
		return out.sort(compareSessionRecords);
	}
}

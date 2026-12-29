import { type SessionKey, sessionKeyId } from "../shared/session.js";

export interface ResidencyEntry {
	key: SessionKey;

	owner?: string;
	openedAt: number;
	lastActiveAt: number;
}

export interface ResidencyOptions {
	now?: () => number;
}

export const RESIDENT_MAX = 12;
export const RESIDENT_IDLE_MS = 15 * 60 * 1000;
export const RESIDENT_SWEEP_MS = 60 * 1000;

export interface ResidentSnapshot {
	key: SessionKey;

	lastActiveAt: number;

	protected: boolean;
}

export function pickIdleEvictions(
	residents: readonly ResidentSnapshot[],
	maxResident = RESIDENT_MAX,
	idleMs = RESIDENT_IDLE_MS,
	now = Date.now(),
): SessionKey[] {
	const protectedCount = residents.reduce((n, r) => n + (r.protected ? 1 : 0), 0);
	const cap = Math.max(0, maxResident - protectedCount);
	const registry = new ResidencyRegistry({ now: () => now });
	for (const resident of residents) {
		if (resident.protected) continue;
		const entry = registry.open(resident.key);
		entry.lastActiveAt = resident.lastActiveAt;
	}
	return registry.evictIdle(cap, idleMs);
}

export class ResidencyRegistry {
	private readonly entries = new Map<string, ResidencyEntry>();
	private readonly now: () => number;

	constructor(options: ResidencyOptions = {}) {
		this.now = options.now ?? (() => Date.now());
	}

	open(key: SessionKey, owner?: string): ResidencyEntry {
		const id = sessionKeyId(key);
		const at = this.now();
		const existing = this.entries.get(id);
		if (existing) {
			existing.lastActiveAt = at;
			if (owner !== undefined) existing.owner = owner;
			return existing;
		}
		const entry: ResidencyEntry = { key, openedAt: at, lastActiveAt: at, ...(owner !== undefined ? { owner } : {}) };
		this.entries.set(id, entry);
		return entry;
	}

	touch(key: SessionKey): void {
		const entry = this.entries.get(sessionKeyId(key));
		if (entry) entry.lastActiveAt = this.now();
	}

	close(key: SessionKey): boolean {
		return this.entries.delete(sessionKeyId(key));
	}

	has(key: SessionKey): boolean {
		return this.entries.has(sessionKeyId(key));
	}

	heldBy(key: SessionKey): string | undefined {
		return this.entries.get(sessionKeyId(key))?.owner;
	}

	entry(key: SessionKey): ResidencyEntry | undefined {
		return this.entries.get(sessionKeyId(key));
	}

	list(): ResidencyEntry[] {
		return Array.from(this.entries.values()).sort((a, b) => b.lastActiveAt - a.lastActiveAt);
	}

	evictIdle(maxResident: number, idleMs: number): SessionKey[] {
		const cap = Math.max(0, Math.floor(maxResident));
		if (this.entries.size <= cap) return [];
		const at = this.now();
		const candidates = Array.from(this.entries.values()).sort((a, b) => a.lastActiveAt - b.lastActiveAt);
		const evicted: SessionKey[] = [];
		let size = this.entries.size;
		for (const entry of candidates) {
			if (size <= cap) break;
			if (at - entry.lastActiveAt < idleMs) break;
			this.entries.delete(sessionKeyId(entry.key));
			evicted.push(entry.key);
			size--;
		}
		return evicted;
	}

	clear(): void {
		this.entries.clear();
	}

	size(): number {
		return this.entries.size;
	}
}

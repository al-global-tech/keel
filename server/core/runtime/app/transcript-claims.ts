import { normalizePathKey } from "../projects-schema.js";

export interface TranscriptOwner {
	clientId: string;
	conversationId: string;
}

export interface TranscriptLease {
	readonly file: string;
	readonly owner: TranscriptOwner;

	release(): boolean;

	transferTo(nextOwner: TranscriptOwner, nextValue?: unknown): TranscriptLease | undefined;
}

export type TranscriptClaimResult =
	| { ok: true; value: unknown; owner: TranscriptOwner; joined: boolean; lease: TranscriptLease }
	| { ok: false; owner: TranscriptOwner };

interface Entry {
	owner: TranscriptOwner;
	value?: unknown;
	pending?: Promise<unknown>;
}

function sameOwner(a: TranscriptOwner, b: TranscriptOwner): boolean {
	return a.clientId === b.clientId && a.conversationId === b.conversationId;
}

function ownerKey(owner: TranscriptOwner): string {
	return `${owner.clientId}\0${owner.conversationId}`;
}

export class TranscriptClaims {
	private readonly entries = new Map<string, Entry>();
	private readonly byConversation = new Map<string, string>();

	static key(file: string): string {
		return normalizePathKey(file);
	}

	ownerOf(file: string): TranscriptOwner | undefined {
		return this.entries.get(TranscriptClaims.key(file))?.owner;
	}

	ownerOfConversation(conversationId: string, clientId?: string): TranscriptOwner | undefined {
		if (clientId !== undefined) {
			const key = this.byConversation.get(ownerKey({ clientId, conversationId }));
			return key ? this.entries.get(key)?.owner : undefined;
		}
		for (const entry of this.entries.values()) {
			if (entry.owner.conversationId === conversationId) return entry.owner;
		}
		return undefined;
	}

	async claim(file: string, owner: TranscriptOwner, open: () => Promise<unknown>): Promise<TranscriptClaimResult> {
		const key = TranscriptClaims.key(file);
		for (;;) {
			const entry = this.entries.get(key);
			if (!entry) {
				const created: Entry = { owner, pending: open() };
				this.entries.set(key, created);
				this.byConversation.set(ownerKey(owner), key);
				try {
					const value = await created.pending;
					if (this.entries.get(key) === created) {
						created.value = value;

						created.pending = undefined;
					}
					return { ok: true, value, owner, joined: false, lease: this.makeLease(file, owner) };
				} catch (error) {
					if (this.entries.get(key) === created) this.drop(key, owner);
					throw error;
				}
			}
			if (sameOwner(entry.owner, owner)) {
				if (entry.pending) {
					const value = await entry.pending;
					return { ok: true, value, owner: entry.owner, joined: true, lease: this.makeLease(file, entry.owner) };
				}
				return {
					ok: true,
					value: entry.value,
					owner: entry.owner,
					joined: true,
					lease: this.makeLease(file, entry.owner),
				};
			}
			if (entry.pending) {
				try {
					await entry.pending;
				} catch {}

				continue;
			}
			return { ok: false, owner: entry.owner };
		}
	}

	adopt(file: string, owner: TranscriptOwner, value: unknown): TranscriptClaimResult {
		const key = TranscriptClaims.key(file);
		const entry = this.entries.get(key);
		if (!entry) {
			this.entries.set(key, { owner, value });
			this.byConversation.set(ownerKey(owner), key);
			return { ok: true, value, owner, joined: false, lease: this.makeLease(file, owner) };
		}
		if (sameOwner(entry.owner, owner)) {
			entry.value = value;
			this.byConversation.set(ownerKey(owner), key);
			return { ok: true, value, owner: entry.owner, joined: true, lease: this.makeLease(file, entry.owner) };
		}
		return { ok: false, owner: entry.owner };
	}

	transferOrAdopt(file: string, from: TranscriptOwner, to: TranscriptOwner, value: unknown): boolean {
		const key = TranscriptClaims.key(file);
		const entry = this.entries.get(key);
		if (!entry) {
			this.entries.set(key, { owner: to, value });
			this.byConversation.set(ownerKey(to), key);
			return true;
		}
		if (entry.pending) return false;
		if (sameOwner(entry.owner, to)) {
			entry.value = value;
			return true;
		}
		if (!sameOwner(entry.owner, from)) return false;
		this.byConversation.delete(ownerKey(from));
		entry.owner = to;
		entry.value = value;
		this.byConversation.set(ownerKey(to), key);
		return true;
	}

	release(file: string, owner?: TranscriptOwner): boolean {
		const key = TranscriptClaims.key(file);
		const entry = this.entries.get(key);
		if (!entry || entry.pending) return false;
		if (owner && !sameOwner(entry.owner, owner)) return false;
		this.drop(key, entry.owner);
		return true;
	}

	releaseConversation(conversationId: string, clientId?: string): boolean {
		if (clientId !== undefined) {
			const key = this.byConversation.get(ownerKey({ clientId, conversationId }));
			if (!key) return false;
			const entry = this.entries.get(key);
			if (!entry || entry.pending || !sameOwner(entry.owner, { clientId, conversationId })) return false;
			this.drop(key, entry.owner);
			return true;
		}
		for (const [key, entry] of this.entries) {
			if (entry.pending || entry.owner.conversationId !== conversationId) continue;
			this.drop(key, entry.owner);
			return true;
		}
		return false;
	}

	releaseClient(clientId: string): void {
		for (const [key, entry] of this.entries) {
			if (entry.pending || entry.owner.clientId !== clientId) continue;
			this.drop(key, entry.owner);
		}
	}

	clear(): void {
		this.entries.clear();
		this.byConversation.clear();
	}

	size(): number {
		return this.entries.size;
	}

	private makeLease(file: string, owner: TranscriptOwner): TranscriptLease {
		return {
			file,
			owner,
			release: () => this.release(file, owner),
			transferTo: (nextOwner, nextValue) => {
				const key = TranscriptClaims.key(file);
				const val = nextValue !== undefined ? nextValue : this.entries.get(key)?.value;
				if (!this.transferOrAdopt(file, owner, nextOwner, val)) return undefined;
				return this.makeLease(file, nextOwner);
			},
		};
	}

	private drop(key: string, owner: TranscriptOwner): void {
		this.entries.delete(key);
		const ok = ownerKey(owner);
		if (this.byConversation.get(ok) === key) this.byConversation.delete(ok);
	}
}

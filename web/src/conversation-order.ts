import { useSyncExternalStore } from "react";
import { apiFetch, requestJson } from "./api-client";
import { normalizeSessionPathKey as normalize } from "./path-key";
import { sessionIdentityKeys } from "./session-identity";

export interface ConversationOrderTarget {
	id?: string;
	sessionId?: string | null;
	sessionFile?: string | null;
	path?: string;
	parentId?: string;
	pinned?: boolean;

	modified?: number;

	editedAt?: number;

	family?: number;
}

interface Position {
	key: number;

	orderedAt: number;
	promoted: number;
	sessionId?: string;
	parent?: Position;
}

const PROMOTED_STORAGE_KEY = "pi-web-ui:conv-order-promoted:v1";

export const conversationOrderScope = (engine = "pi", cwd: string) => JSON.stringify([engine, normalize(cwd)]);

export class ConversationOrder {
	private positions = new Map<string, Position>();
	private initialized = new Set<string>();
	private nextKey = 0;
	private version = 0;
	private listeners = new Set<() => void>();
	private submittedEvents = new Set<string>();
	private persistedPromoted = new Map<string, number>();

	private persistedDirty = false;

	constructor(private readonly onPersist?: () => void) {
		this.restorePromoted();
	}

	private writeSessionCache() {
		try {
			if (typeof sessionStorage === "undefined") return;
			while (this.persistedPromoted.size > 512) {
				this.persistedPromoted.delete(this.persistedPromoted.keys().next().value!);
			}
			sessionStorage.setItem(
				PROMOTED_STORAGE_KEY,
				JSON.stringify({ version: this.version, entries: [...this.persistedPromoted.entries()] }),
			);
		} catch {}
	}

	private restorePromoted() {
		try {
			if (typeof sessionStorage === "undefined") return;
			const raw = sessionStorage.getItem(PROMOTED_STORAGE_KEY);
			if (!raw) return;
			const parsed = JSON.parse(raw) as { version?: number; entries?: [string, number][] };
			if (typeof parsed.version === "number" && parsed.version > this.version) {
				this.version = parsed.version;
			}
			if (Array.isArray(parsed.entries)) {
				for (const [key, val] of parsed.entries) {
					if (typeof key === "string" && typeof val === "number" && val > 0) {
						this.persistedPromoted.set(key, val);
					}
				}
			}
		} catch {}
	}

	private savePromoted() {
		this.writeSessionCache();
		this.onPersist?.();
	}

	private markPersistedDirty() {
		this.persistedDirty = true;
		this.onPersist?.();
	}

	persistSessionCacheIfDirty() {
		if (!this.persistedDirty) return;
		this.writeSessionCache();
	}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	getSnapshot = () => this.version;

	private aliases(scope: string, target: ConversationOrderTarget): string[] {

		const idKey = target.id ? normalize(target.id) : "";
		return sessionIdentityKeys(target)
			.filter((key) => !(idKey && key.startsWith("sid:") && key.slice(4) === idKey))
			.map(
				(key) =>
					`${scope}:${key.startsWith("conv:") ? `conversation:${key.slice(5)}` : key.startsWith("sid:") ? `session:${key.slice(4)}` : key}`,
			);
	}

	private remember(scope: string, target: ConversationOrderTarget): Position {
		const aliases = this.aliases(scope, target);
		const candidates = aliases.flatMap((key) => this.positions.get(key) ?? []);
		const realTargetSessionId =
			target.sessionId && (!target.id || normalize(target.sessionId) !== normalize(target.id))
				? normalize(target.sessionId)
				: undefined;
		const sessionId = realTargetSessionId ?? candidates.find((entry) => entry.sessionId)?.sessionId;
		const known = [
			...new Set(candidates.filter((entry) => !sessionId || !entry.sessionId || entry.sessionId === sessionId)),
		].sort((a, b) => a.key - b.key);

		const edited = target.editedAt ?? (target.path ? target.modified : undefined);
		const orderedAt = edited ?? 0;
		const position: Position = known[0] ?? { key: this.nextKey++, orderedAt, promoted: 0 };
		if (position.promoted === 0 && this.persistedPromoted.size > 0) {
			for (const key of aliases) {
				const saved = this.persistedPromoted.get(key);
				if (saved && saved > position.promoted) position.promoted = saved;
			}
		}
		if (sessionId) position.sessionId = sessionId;
		if (edited != null) {
			if ((!this.initialized.has(scope) && position.promoted === 0) || edited > position.orderedAt) {
				position.orderedAt = edited;
			}
		}
		for (const duplicate of known.slice(1)) {
			position.promoted = Math.max(position.promoted, duplicate.promoted);
			for (const [key, entry] of this.positions) {
				if (entry === duplicate) this.positions.set(key, position);
				if (entry.parent === duplicate) entry.parent = position;
			}
		}
		for (const key of aliases) this.positions.set(key, position);
		if (position.promoted > 0) {
			let addedPersistentAlias = false;
			for (const key of aliases) {
				if ((this.persistedPromoted.get(key) ?? 0) < position.promoted) {
					this.persistedPromoted.delete(key);
					this.persistedPromoted.set(key, position.promoted);
					if (!key.includes("]:conversation:")) addedPersistentAlias = true;
				}
			}

			if (addedPersistentAlias) this.markPersistedDirty();
		}
		if (target.parentId) {
			position.parent = this.positions.get(`${scope}:conversation:${target.parentId}`);
		} else if (target.id) {
			delete position.parent;
		}
		this.promoteAncestors(position);
		return position;
	}

	private promoteAncestors(position: Position) {
		const visited = new Set<Position>();
		for (let parent = position.parent; parent && !visited.has(parent); parent = parent.parent) {
			visited.add(parent);
			parent.promoted = Math.max(parent.promoted, position.promoted);
			if (position.promoted > 0) {
				parent.orderedAt = Math.max(parent.orderedAt, position.orderedAt);
			}
		}
	}

	observe(scope: string, targets: readonly ConversationOrderTarget[], complete = true) {
		for (const target of targets) this.remember(scope, target);
		if (complete && targets.length > 0) this.initialized.add(scope);
	}

	sort<T>(scope: string, items: readonly T[], targetOf: (item: T) => ConversationOrderTarget, initialize = true): T[] {
		const entries = items.map((item) => ({ item, target: targetOf(item) }));
		this.observe(
			scope,
			entries.map((entry) => entry.target),
			initialize,
		);
		const ranked = entries.map(({ item, target }) => ({
			item,
			family: target.family ?? 0,
			pinned: Boolean(target.pinned),
			position: this.remember(scope, target),
		}));
		ranked.sort(
			(a, b) =>
				a.family - b.family ||
				(a.pinned === b.pinned ? 0 : a.pinned ? -1 : 1) ||
				b.position.orderedAt - a.position.orderedAt ||
				b.position.promoted - a.position.promoted ||
				a.position.key - b.position.key,
		);
		return ranked.map(({ item }) => item);
	}

	key(scope: string, target: ConversationOrderTarget): number {
		return this.remember(scope, target).key;
	}

	promote(scope: string, target: ConversationOrderTarget, eventId?: string) {
		const position = this.remember(scope, target);
		if (eventId) {
			const key = JSON.stringify([scope, target.sessionId || target.id, eventId]);
			if (this.submittedEvents.has(key)) return;
			this.submittedEvents.add(key);
			if (this.submittedEvents.size > 512) this.submittedEvents.delete(this.submittedEvents.values().next().value!);
		}
		position.promoted = ++this.version;
		position.orderedAt = Math.max(position.orderedAt, Date.now());
		for (const key of this.aliases(scope, target)) {
			this.persistedPromoted.delete(key);
			this.persistedPromoted.set(key, position.promoted);
		}
		this.savePromoted();
		this.promoteAncestors(position);
		for (const listener of this.listeners) listener();
	}

	exportPersistentState(): { version: number; entries: [string, number][] } {
		const entries = [...this.persistedPromoted.entries()]
			.filter(([key, val]) => !key.includes("]:conversation:") && val > 0)
			.sort((a, b) => a[1] - b[1])
			.slice(-512);
		return { version: this.version, entries };
	}

	hydrate(data: { version?: number; entries?: [string, number][] } | null | undefined): boolean {
		if (!data) return false;
		let changed = false;
		if (typeof data.version === "number" && Number.isFinite(data.version) && data.version > this.version) {
			this.version = Math.floor(data.version);
		}
		if (Array.isArray(data.entries)) {
			for (const pair of data.entries) {
				if (!Array.isArray(pair) || pair.length < 2) continue;
				const [key, val] = pair;
				if (typeof key !== "string" || !key || key.includes("]:conversation:")) continue;
				if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) continue;
				if ((this.persistedPromoted.get(key) ?? 0) < val) {
					this.persistedPromoted.delete(key);
					this.persistedPromoted.set(key, val);
					changed = true;
				}
				if (val > this.version) this.version = Math.floor(val);
			}
		}
		for (const [key, pos] of this.positions) {
			const saved = this.persistedPromoted.get(key);
			if (saved && saved > pos.promoted) {
				pos.promoted = saved;
				this.promoteAncestors(pos);
				changed = true;
			}
		}
		if (changed) {
			this.writeSessionCache();
			for (const listener of this.listeners) listener();
		}
		return changed;
	}

	clear() {
		this.positions.clear();
		this.initialized.clear();
		this.submittedEvents.clear();
		this.persistedPromoted.clear();
		try {
			if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(PROMOTED_STORAGE_KEY);
		} catch {}
		this.nextKey = 0;
		this.version++;
		for (const listener of this.listeners) listener();
	}
}

let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncPending = false;
let loadPromise: Promise<void> | null = null;

function flushConversationOrderSync(keepalive = false) {
	if (syncTimer) {
		clearTimeout(syncTimer);
		syncTimer = null;
	}

	conversationOrder.persistSessionCacheIfDirty();
	if (!syncPending || typeof window === "undefined") return;
	syncPending = false;
	const payload = conversationOrder.exportPersistentState();
	if (payload.entries.length === 0 && payload.version === 0) return;
	void apiFetch("/api/conversation-order", {
		method: "PUT",
		body: payload,
		...(keepalive ? { keepalive: true } : {}),
	}).catch(() => {});
}

function scheduleConversationOrderSync() {
	if (typeof window === "undefined") return;
	syncPending = true;
	if (syncTimer) clearTimeout(syncTimer);
	syncTimer = setTimeout(() => {
		syncTimer = null;
		flushConversationOrderSync(false);
	}, 200);
}

if (typeof window !== "undefined") {
	window.addEventListener("pagehide", () => flushConversationOrderSync(true));
}

export function loadConversationOrderFromServer(): Promise<void> {
	if (typeof window === "undefined") return Promise.resolve();
	if (loadPromise) return loadPromise;
	loadPromise = requestJson<{ version?: number; entries?: [string, number][] }>("/api/conversation-order")
		.then((data) => {
			conversationOrder.hydrate(data);
		})
		.catch(() => {})
		.finally(() => {
			loadPromise = null;
		});
	return loadPromise;
}

export const conversationOrder = new ConversationOrder(scheduleConversationOrderSync);

export function recordUserPrompt(
	state: { engine?: string; cwd: string; conversationId: string; sessionId?: string; sessionFile?: string },
	conversations: readonly (ConversationOrderTarget & { cwd: string })[],
	eventId?: string,
) {
	const byId = new Map(conversations.map((conversation) => [conversation.id, conversation]));
	const active = byId.get(state.conversationId);
	const target = {
		...active,
		id: state.conversationId,
		sessionId: state.sessionId || active?.sessionId,
		sessionFile: state.sessionFile || active?.sessionFile,
	};
	const ancestry: ConversationOrderTarget[] = [target];
	const visited = new Set([target.id]);
	let root = active;
	while (root?.parentId && !visited.has(root.parentId)) {
		const parent = byId.get(root.parentId);
		if (!parent) break;
		visited.add(root.parentId);
		ancestry.push(parent);
		root = parent;
	}
	const targetCwd = root?.cwd ?? state.cwd;

	const allScope = conversationOrderScope("all", targetCwd);
	conversationOrder.observe(allScope, ancestry, false);
	conversationOrder.promote(allScope, target, eventId);
}

export function useConversationOrderVersion(): number {
	return useSyncExternalStore(conversationOrder.subscribe, conversationOrder.getSnapshot);
}

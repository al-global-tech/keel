import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { BgTaskEntry } from "./bg-task-entry";
import { isTerminalBgStatus } from "./bg-task-entry";
import { collectBgTasks, summarizeBgTasks, type BgTaskCounts } from "./bg-task-registry";
import type { UiMessage } from "./types";

const CLEARED_KEY_PREFIX = "pi-web-ui:bg-tasks-cleared:";

const CLEARED_MAX = 200;

const cache = new Map<string, ReadonlySet<string>>();
const listeners = new Set<() => void>();
const EMPTY: ReadonlySet<string> = new Set();

function storageKey(conversationId: string): string {
	return `${CLEARED_KEY_PREFIX}${conversationId}`;
}

function normalizeIds(raw: unknown): ReadonlySet<string> {
	if (!Array.isArray(raw)) return EMPTY;
	const ids = raw.filter((id): id is string => typeof id === "string" && id.length > 0).slice(-CLEARED_MAX);
	return ids.length === 0 ? EMPTY : new Set(ids);
}

function loadCleared(conversationId: string): ReadonlySet<string> {
	try {
		const raw = localStorage.getItem(storageKey(conversationId));
		if (!raw) return EMPTY;
		return normalizeIds(JSON.parse(raw));
	} catch {
		return EMPTY;
	}
}

function getCleared(conversationId: string): ReadonlySet<string> {
	if (!conversationId) return EMPTY;
	const hit = cache.get(conversationId);
	if (hit) return hit;
	const loaded = loadCleared(conversationId);
	cache.set(conversationId, loaded);
	return loaded;
}

function writeCleared(conversationId: string, next: ReadonlySet<string>): void {
	if (!conversationId) return;
	cache.set(conversationId, next);
	try {
		if (next.size === 0) localStorage.removeItem(storageKey(conversationId));
		else localStorage.setItem(storageKey(conversationId), JSON.stringify([...next].slice(-CLEARED_MAX)));
	} catch {}
	for (const listener of listeners) listener();
}

function subscribe(onStoreChange: () => void): () => void {
	listeners.add(onStoreChange);
	return () => {
		listeners.delete(onStoreChange);
	};
}

const deriveCache = new WeakMap<readonly UiMessage[], { cleared: ReadonlySet<string>; result: BgTaskEntry[] }>();

export function selectBgTasks(messages: readonly UiMessage[] | undefined, cleared: ReadonlySet<string>): BgTaskEntry[] {
	if (!messages || messages.length === 0) return [];
	const hit = deriveCache.get(messages);
	if (hit && hit.cleared === cleared) return hit.result;
	const result = collectBgTasks(messages, cleared);
	deriveCache.set(messages, { cleared, result });
	return result;
}

export interface BgTaskState {

	tasks: BgTaskEntry[];
	counts: BgTaskCounts;

	clearFinished: () => void;

	clearTask: (taskId: string) => void;
}

export function useBgTasks(
	messages: readonly UiMessage[] | undefined,
	conversationId: string | undefined,
): BgTaskState {
	const id = conversationId ?? "";
	const cleared = useSyncExternalStore(
		subscribe,
		() => getCleared(id),
		() => EMPTY,
	);
	const tasks = useMemo(() => selectBgTasks(messages, cleared), [messages, cleared]);
	const counts = useMemo(() => summarizeBgTasks(tasks), [tasks]);

	const clearTask = useCallback(
		(taskId: string) => {
			if (!id || !taskId) return;
			const current = getCleared(id);
			if (current.has(taskId)) return;
			const next = new Set(current);
			next.add(taskId);
			writeCleared(id, next);
		},
		[id],
	);

	const clearFinished = useCallback(() => {
		if (!id) return;
		const current = getCleared(id);
		const next = new Set(current);
		for (const task of tasks) {
			if (isTerminalBgStatus(task.status)) next.add(task.id);
		}
		if (next.size === current.size) return;
		writeCleared(id, next);
	}, [id, tasks]);

	return { tasks, counts, clearFinished, clearTask };
}

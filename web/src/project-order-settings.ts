import { useSyncExternalStore } from "react";

const MANUAL_KEY = "pi-web-ui:project-order-manual";
const ORDER_KEY = "pi-web-ui:lp-project-order";

const FIRST_SEEN_MAX = 400;

const listeners = new Set<() => void>();

function emit(): void {
	for (const l of listeners) l();
}

function subscribe(onStoreChange: () => void): () => void {
	listeners.add(onStoreChange);
	return () => {
		listeners.delete(onStoreChange);
	};
}

interface PersistedOrder {

	order: string[];

	firstSeen: Record<string, number>;
}

function readOrderState(): PersistedOrder {
	try {
		const raw = localStorage.getItem(ORDER_KEY);
		if (raw) {
			const parsed = JSON.parse(raw) as Partial<PersistedOrder>;
			const order = Array.isArray(parsed.order)
				? parsed.order.filter((key): key is string => typeof key === "string" && key.length > 0)
				: [];
			const firstSeen: Record<string, number> = {};
			const rawFirstSeen = parsed.firstSeen;
			if (rawFirstSeen && typeof rawFirstSeen === "object") {
				for (const [key, value] of Object.entries(rawFirstSeen)) {
					if (typeof value === "number" && Number.isFinite(value) && value > 0) firstSeen[key] = value;
				}
			}
			return { order, firstSeen };
		}
	} catch {}
	return { order: [], firstSeen: {} };
}

function writeOrderState(next: PersistedOrder): void {
	try {
		localStorage.setItem(ORDER_KEY, JSON.stringify(next));
	} catch {}
}

export function useProjectOrderManual(): boolean {
	return useSyncExternalStore(subscribe, loadProjectOrderManual);
}

export function loadProjectOrderManual(): boolean {
	try {
		return localStorage.getItem(MANUAL_KEY) === "1";
	} catch {
		return false;
	}
}

export function saveProjectOrderManual(on: boolean): void {
	try {
		localStorage.setItem(MANUAL_KEY, on ? "1" : "0");
	} catch {}
	emit();
}

export function loadProjectOrder(): string[] {
	return readOrderState().order;
}

export function saveProjectOrder(order: readonly string[]): void {
	if (order.length === 0) return;
	const current = readOrderState();
	if (current.order.length === order.length && current.order.every((key, i) => key === order[i])) return;
	writeOrderState({ ...current, firstSeen: current.firstSeen, order: [...order] });
}

export function projectFirstSeen(paths: readonly string[]): Map<string, number> {
	const current = readOrderState();
	const map = new Map(Object.entries(current.firstSeen));
	const now = Date.now();
	let added = false;
	for (const path of paths) {
		if (map.has(path)) continue;
		map.set(path, now);
		added = true;
	}
	if (!added) return map;
	const kept = [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, FIRST_SEEN_MAX);
	writeOrderState({ ...current, firstSeen: Object.fromEntries(kept) });
	return new Map(kept);
}

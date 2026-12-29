import { useSyncExternalStore } from "react";

export interface FooterStatusContent {

	render(container: HTMLElement): void | (() => void);
}

export interface FooterStatus {

	text: string;

	tip?: string;

	pluginId?: string;

	action?: string;

	content?: FooterStatusContent;
}

const statuses = new Map<string, FooterStatus>();
const listeners = new Set<() => void>();
let snapshot: ReadonlyMap<string, FooterStatus> = new Map();

function rebuild(): void {
	snapshot = new Map(statuses);
	for (const listener of listeners) {
		try {
			listener();
		} catch {}
	}
}

export function setFooterStatus(key: string, value: FooterStatus | null): boolean {
	const id = String(key ?? "").trim();
	if (!id) return false;
	const prev = statuses.get(id);
	if (value === null) {
		if (!prev) return false;
		statuses.delete(id);
		rebuild();
		return true;
	}
	const text = String(value.text ?? "").trim();
	if (!text) {
		if (!prev) return false;
		statuses.delete(id);
		rebuild();
		return true;
	}
	const next: FooterStatus = {
		text,
		...(value.tip ? { tip: value.tip } : {}),
		...(value.pluginId ? { pluginId: value.pluginId } : {}),
		...(value.action ? { action: value.action } : {}),

		...(typeof value.content?.render === "function" ? { content: value.content } : {}),
	};
	if (
		prev &&
		prev.text === next.text &&
		prev.tip === next.tip &&
		prev.action === next.action &&

		prev.content?.render === next.content?.render
	)
		return false;
	statuses.set(id, next);
	rebuild();
	return true;
}

export function clearFooterStatus(key: string): void {
	setFooterStatus(key, null);
}

export function clearFooterStatusesOf(pluginId: string): void {
	let changed = false;
	for (const [key, value] of statuses) {
		if (value.pluginId !== pluginId) continue;
		statuses.delete(key);
		changed = true;
	}
	if (changed) rebuild();
}

export function getFooterStatus(key?: string): FooterStatus | null {
	if (key) return snapshot.get(key) ?? null;
	for (const value of snapshot.values()) return value;
	return null;
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useFooterStatuses(): ReadonlyMap<string, FooterStatus> {
	return useSyncExternalStore(
		subscribe,
		() => snapshot,
		() => snapshot,
	);
}

export function useFooterStatus(key?: string): FooterStatus | null {
	const all = useFooterStatuses();
	if (key) return all.get(key) ?? null;
	for (const value of all.values()) return value;
	return null;
}

export function resetFooterStatuses(): void {
	statuses.clear();
	rebuild();
}

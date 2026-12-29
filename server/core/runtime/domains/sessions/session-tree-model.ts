import type { SessionTreeEntry, SessionTreeEntryKind, SessionTreeFilter } from "../../../../../shared/protocol.js";
import type { TurnEntry } from "../../contracts/turns.js";

export interface SessionTreeModelInput {
	entries: readonly TurnEntry[];
	leafId: string | null;
	filter: SessionTreeFilter;
}

const PREVIEW_MAX = 120;

function kindOf(entry: TurnEntry): SessionTreeEntryKind {
	switch (entry.type) {
		case "message":
			return "message";
		case "compaction":
			return "compaction";
		case "branch_summary":
			return "branch_summary";
		case "custom":
		case "custom_message":
			return "custom";
		default:
			return "other";
	}
}

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (typeof block === "string") parts.push(block);
		else if (block && typeof block === "object") {
			const text = (block as { text?: unknown }).text;
			if (typeof text === "string" && text) parts.push(text);
		}
	}
	return parts.join(" ");
}

function toolNamesOf(entry: TurnEntry): string[] {
	if (entry.type !== "message") return [];
	const content = entry.message?.content;
	if (!Array.isArray(content)) return [];
	const names: string[] = [];
	for (const block of content) {
		if (!block || typeof block !== "object") continue;
		const tool = block as { type?: unknown; name?: unknown };
		if (tool.type !== "toolCall" || typeof tool.name !== "string" || !tool.name) continue;
		if (names.includes(tool.name)) continue;
		names.push(tool.name);
		if (names.length >= 3) break;
	}
	return names;
}

function clampPreview(raw: string): string {
	const flat = raw.replace(/\s+/g, " ").trim();
	if (flat.length <= PREVIEW_MAX) return flat;
	return `${flat.slice(0, PREVIEW_MAX - 1)}…`;
}

function previewOf(entry: TurnEntry, kind: SessionTreeEntryKind): string {
	if (kind === "message") return clampPreview(textOf(entry.message?.content));
	if (kind === "compaction" || kind === "branch_summary") return clampPreview(entry.summary ?? "");
	if (kind === "custom") {
		const body = entry.type === "custom_message" ? textOf(entry.content) : (entry.customType ?? "");
		return clampPreview(body);
	}
	return clampPreview(entry.type);
}

function fillsEditorOf(entry: TurnEntry): boolean {
	if (entry.type === "custom_message") return true;
	return entry.type === "message" && entry.message?.role === "user";
}

function newLeafOf(entry: TurnEntry): string | null {
	if (fillsEditorOf(entry)) return entry.parentId ?? null;
	return entry.id;
}

function isVisible(entry: TurnEntry, kind: SessionTreeEntryKind, filter: SessionTreeFilter): boolean {
	if (entry.type === "label") return false;
	if (filter === "all") return true;
	if (filter === "user") return kind === "message" && entry.message?.role === "user";
	if (kind === "compaction" || kind === "branch_summary") return true;
	if (kind === "custom") return entry.display === true;
	return kind === "message" && (entry.message?.role === "user" || entry.message?.role === "assistant");
}

function resolveLabels(entries: readonly TurnEntry[]): Map<string, string> {
	const labels = new Map<string, string>();
	for (const entry of entries) {
		if (entry.type !== "label" || !entry.targetId) continue;
		if (entry.label) labels.set(entry.targetId, entry.label);
		else labels.delete(entry.targetId);
	}
	return labels;
}

export function effectiveLeafId(entries: readonly TurnEntry[], leafId: string | null): string | null {
	const byId = new Map(entries.map((entry) => [entry.id, entry]));
	let cursor = leafId;
	while (cursor) {
		const entry = byId.get(cursor);
		if (!entry) return null;
		if (entry.type !== "label") return cursor;
		cursor = entry.parentId ?? null;
	}
	return null;
}

function activeIds(entries: readonly TurnEntry[], leafId: string | null): Set<string> {
	const byId = new Map(entries.map((entry) => [entry.id, entry]));
	const active = new Set<string>();
	let cursor = leafId;
	while (cursor && !active.has(cursor)) {
		active.add(cursor);
		cursor = byId.get(cursor)?.parentId ?? null;
	}
	return active;
}

export function entryChain(byId: ReadonlyMap<string, TurnEntry>, id: string | null): string[] {
	const chain: string[] = [];
	const seen = new Set<string>();
	let cursor = id;
	while (cursor && !seen.has(cursor)) {
		seen.add(cursor);
		chain.push(cursor);
		cursor = byId.get(cursor)?.parentId ?? null;
	}
	return chain.reverse();
}

export function buildSessionTree(input: SessionTreeModelInput): SessionTreeEntry[] {
	const { entries, filter } = input;
	const labels = resolveLabels(entries);
	const leafId = effectiveLeafId(entries, input.leafId);
	const active = activeIds(entries, leafId);
	const byId = new Map(entries.map((entry) => [entry.id, entry]));

	const leafChain = entryChain(byId, leafId);
	const abandonsFor = (newLeafId: string | null): number => {
		const targetChain = entryChain(byId, newLeafId);
		let common = 0;
		while (common < leafChain.length && common < targetChain.length && leafChain[common] === targetChain[common]) {
			common += 1;
		}
		return leafChain.length - common;
	};
	const childrenOf = new Map<string, TurnEntry[]>();
	const topLevel: TurnEntry[] = [];
	for (const entry of entries) {
		if (entry.type === "label") continue;
		const parentId = entry.parentId ?? null;
		if (parentId && byId.has(parentId)) {
			const list = childrenOf.get(parentId);
			if (list) list.push(entry);
			else childrenOf.set(parentId, [entry]);
		} else {
			topLevel.push(entry);
		}
	}

	const build = (entry: TurnEntry): SessionTreeEntry => {
		const kind = kindOf(entry);
		const tools = toolNamesOf(entry);
		const node: SessionTreeEntry = {
			id: entry.id,
			kind,
			...(entry.message?.role ? { role: entry.message.role } : {}),
			preview: previewOf(entry, kind),
			...(tools.length ? { tools } : {}),
			...(entry.timestamp !== undefined ? { timestamp: entry.timestamp } : {}),
			...(labels.has(entry.id) ? { label: labels.get(entry.id) } : {}),
			active: active.has(entry.id),
			hidden: 0,
			fillsEditor: fillsEditorOf(entry),
			abandons: abandonsFor(newLeafOf(entry)),
			children: [],
		};

		const attach = (raw: TurnEntry): void => {
			const rawKind = kindOf(raw);
			if (isVisible(raw, rawKind, filter)) {
				node.children.push(build(raw));
				return;
			}
			node.hidden += 1;
			for (const grandChild of childrenOf.get(raw.id) ?? []) attach(grandChild);
		};
		for (const child of childrenOf.get(entry.id) ?? []) attach(child);
		return node;
	};

	const roots: SessionTreeEntry[] = [];
	const attachRoot = (raw: TurnEntry): void => {
		if (isVisible(raw, kindOf(raw), filter)) {
			roots.push(build(raw));
			return;
		}
		for (const child of childrenOf.get(raw.id) ?? []) attachRoot(child);
	};
	for (const entry of topLevel) attachRoot(entry);
	return roots;
}

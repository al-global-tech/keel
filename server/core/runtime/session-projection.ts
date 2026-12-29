import {
	buildSessionProjection,
	parseSessionEntries as parseJsonlSessionEntries,
	type FileEntry,
	type SessionEntry,
	type ProjectedSessionEntry,
} from "@earendil-works/pi-coding-agent";
import { toTranscriptInput, type TranscriptInputMessage } from "./transcript-input.js";
import { selectBestSessionLeaf, type AnySessionEntry } from "./session-branch.js";

export type { ProjectedSessionEntry };

export interface SessionTranscript {

	leafId: string | null;

	entries: ProjectedSessionEntry[];

	messages: TranscriptInputMessage[];
}

export function parseSessionEntries(text: string): SessionEntry[] {
	const entries = parseJsonlSessionEntries(text) as FileEntry[];
	return entries.filter((entry) => entry?.type !== "session") as SessionEntry[];
}

function leafOf(entries: AnySessionEntry[]): string | null {
	return selectBestSessionLeaf(entries, null)?.bestLeafId ?? null;
}

function linearizeLegacyEntries(entries: AnySessionEntry[]): AnySessionEntry[] {
	if (entries.every((entry) => typeof entry.id === "string" && entry.id)) return entries;
	const out: AnySessionEntry[] = [];
	let previous: string | null = null;
	entries.forEach((entry, index) => {
		const id = typeof entry.id === "string" && entry.id ? entry.id : `legacy-${index + 1}`;
		out.push(id === entry.id ? entry : ({ ...entry, id, parentId: previous } as AnySessionEntry));
		previous = id;
	});
	return out;
}

export function buildSessionTranscript(entries: AnySessionEntry[]): SessionTranscript {
	const ordered = linearizeLegacyEntries(entries);
	const leafId = leafOf(ordered);
	const projection = buildSessionProjection(ordered as SessionEntry[], leafId);
	return {
		leafId,
		entries: projection.entries,
		messages: projection.messages.map(toTranscriptInput),
	};
}

export function projectSessionText(text: string): SessionTranscript {
	return buildSessionTranscript(parseSessionEntries(text));
}

export interface SessionBranch {

	leafId: string | null;

	branchIds: Set<string>;

	deletedIds: Set<string>;
}

export function selectSessionBranch(entries: AnySessionEntry[]): SessionBranch {
	const byId = new Map<string, AnySessionEntry>();
	for (const entry of entries) {
		if (!entry || entry.type === "session") continue;
		if (typeof entry.id === "string" && entry.id) byId.set(entry.id, entry);
	}
	const leafId = leafOf(entries);
	const path: string[] = [];
	if (leafId) {
		let current: string | null = leafId;
		while (current && byId.has(current) && !path.includes(current)) {
			path.push(current);
			const node: AnySessionEntry = byId.get(current)!;
			current = typeof node.parentId === "string" && node.parentId ? node.parentId : null;
		}
	}
	const branchIds = new Set(path);

	const deletedIds = new Set<string>();
	for (let i = path.length - 1; i >= 0; i--) {
		const entry = byId.get(path[i])!;
		if (entry.type !== "context_edit") continue;
		if (typeof entry.targetId !== "string" || !entry.targetId) continue;
		if (entry.replacement === null) deletedIds.add(entry.targetId);
		else deletedIds.delete(entry.targetId);
	}
	return { leafId, branchIds, deletedIds };
}

export function isVisibleOnBranch(branch: SessionBranch, id: string | undefined): boolean {
	if (!branch.leafId) return true;
	return typeof id === "string" && id.length > 0 && branch.branchIds.has(id) && !branch.deletedIds.has(id);
}

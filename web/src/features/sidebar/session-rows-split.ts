import type { SessionRow, SessionRowsFrame } from "../../types";
import type { ConversationOrderTarget } from "../../conversation-order";
import { isBlankSessionRow, sessionKeyId } from "../../../../shared/session";
import { rowId } from "./session-row-view";

export interface SplitSessionRows {

	running: SessionRow[];

	idle: Record<string, SessionRow[]>;
}

function isIdleSeatBlank(row: SessionRow, activeConversationId?: string): boolean {
	if (row.ephemeral) return false;
	if (!isBlankSessionRow(row)) return false;
	if (activeConversationId && rowId(row) === activeConversationId) return false;
	if (row.lineage?.parent) return false;
	const activity = row.activity;
	if (activity.streaming || activity.pending || activity.question !== undefined || activity.elsewhere !== undefined) {
		return false;
	}
	return true;
}

export function splitSessionRows(
	framesByProject: Record<string, SessionRowsFrame>,
	normalizeProject: (path: string) => string,
	activeConversationId?: string,
): SplitSessionRows {

	const ownerOf = new Map<string, string>();
	for (const [projectKey, frame] of Object.entries(framesByProject)) {
		const key = normalizeProject(projectKey) || projectKey;
		for (const row of frame.rows) {
			const id = sessionKeyId(row.key);
			const own = normalizeProject(row.project) || key;
			const prev = ownerOf.get(id);
			if (prev === undefined || (prev !== own && own === key)) ownerOf.set(id, key);
		}
	}

	const running: SessionRow[] = [];
	const idle: Record<string, SessionRow[]> = {};
	for (const [projectKey, frame] of Object.entries(framesByProject)) {
		const key = normalizeProject(projectKey) || projectKey;
		const history: SessionRow[] = [];
		for (const row of frame.rows) {
			if (ownerOf.get(sessionKeyId(row.key)) !== key) continue;
			if (isIdleSeatBlank(row, activeConversationId)) continue;
			if (row.resident || row.activity.elsewhere !== undefined) running.push(row);
			else history.push(row);
		}
		idle[key] = history;
	}
	return { running, idle };
}

export function allSessionRows(framesByProject: Record<string, SessionRowsFrame> | undefined): SessionRow[] {
	return framesByProject ? Object.values(framesByProject).flatMap((frame) => frame.rows) : [];
}

export function sessionRowsHasMoreByProject(
	framesByProject: Record<string, SessionRowsFrame> | undefined,
	normalizeProject: (path: string) => string,
): Record<string, boolean> {
	const out: Record<string, boolean> = {};
	for (const [projectKey, frame] of Object.entries(framesByProject ?? {})) {
		if (!frame.hasMore) continue;
		const key = normalizeProject(projectKey) || projectKey;
		out[key] = true;
	}
	return out;
}

export function conversationOrderTargets(
	framesByProject: Record<string, SessionRowsFrame> | undefined,
): Array<ConversationOrderTarget & { cwd: string }> {
	const rows = allSessionRows(framesByProject);
	const idByKey = new Map(rows.map((row) => [`${row.key.engine}:${row.key.id}`.toLowerCase(), rowId(row)]));
	return rows.map((row) => ({
		id: rowId(row),
		cwd: row.project,
		sessionId: row.key.id,
		...((row.address ?? "") && row.address !== row.key.id ? { sessionFile: row.address } : {}),
		...(row.lineage?.parent
			? {
					parentId:
						idByKey.get(`${row.lineage.parent.engine}:${row.lineage.parent.id}`.toLowerCase()) ?? row.lineage.parent.id,
				}
			: {}),
		pinned: row.pinned,
		modified: row.modified,
		...(row.editedAt !== undefined ? { editedAt: row.editedAt } : {}),
	}));
}

export function findSessionRow(
	framesByProject: Record<string, SessionRowsFrame> | undefined,
	id: string | undefined,
): SessionRow | undefined {
	if (!id) return undefined;
	const target = id.trim().toLowerCase();
	return allSessionRows(framesByProject).find(
		(row) => rowId(row).toLowerCase() === target || row.key.id.toLowerCase() === target,
	);
}

export function findSessionRowBySessionId(
	framesByProject: Record<string, SessionRowsFrame> | undefined,
	sessionId: string | undefined,
): SessionRow | undefined {
	if (!sessionId) return undefined;
	const target = sessionId.trim().toLowerCase();
	return allSessionRows(framesByProject).find((row) => row.key.id.toLowerCase() === target);
}

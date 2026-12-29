import { sessionKeyId, type SessionKey } from "../../../../shared/session";
import type { SessionRow } from "../../types";

export function rowId(row: SessionRow): string {
	return row.key.id;
}

export function rowAddress(row: SessionRow): string {
	return row.address ?? row.key.id;
}

export function rowProbeOf(row: SessionRow): { id?: string; sessionId?: string; sessionFile?: string; path?: string } {
	return { id: rowId(row), sessionId: row.key.id, sessionFile: rowAddress(row), path: rowAddress(row) };
}

export function rowParentId(row: SessionRow): string | undefined {
	return row.lineage?.parent?.id;
}

export function rowLookupByIds(rows: readonly SessionRow[]): Map<string, SessionRow> {
	const map = new Map<string, SessionRow>();
	for (const row of rows) {
		for (const id of [row.key.id, rowId(row), row.address]) {
			if (id && !map.has(id)) map.set(id, row);
		}
	}
	return map;
}

export function rowDepth(row: SessionRow): number {
	return row.lineage?.depth ?? 0;
}

export function rowChildCount(row: SessionRow): number {
	return row.lineage?.childCount ?? 0;
}

export function rowFamilyId(row: SessionRow): string {
	return sessionKeyId(row.key);
}

export function rowParentKey(row: SessionRow): SessionKey | undefined {
	return row.lineage?.parent;
}

export function rowParentFamilyId(row: SessionRow): string | undefined {
	const parent = rowParentKey(row);
	return parent ? sessionKeyId(parent) : undefined;
}

export function rowIsEphemeral(row: SessionRow): boolean {
	return row.ephemeral === true;
}

export function rowIsEphemeralSubagent(row: SessionRow): boolean {
	return rowIsEphemeral(row) && Boolean(row.lineage?.parent);
}

export function rowIsSubagent(row: SessionRow): boolean {
	return Boolean(row.lineage?.parent);
}

export function rowIsSubagentChild(row: SessionRow): boolean {
	return row.persisted && Boolean(row.lineage?.parent);
}

type Badges = NonNullable<SessionRow["badges"]>;

export interface SessionRowView {
	id: string;
	familyId: string;
	sessionId: string;
	address: string;
	project: string;
	engine: SessionRow["key"]["engine"];
	title: string;
	displayName: string;
	firstMessage: string;
	messageCount: number;
	modified: number;
	editedAt?: number;
	pinned: boolean;
	persisted: boolean;
	resident: boolean;
	isStreaming: boolean;
	completionPending: boolean;
	hasQuestion: boolean;
	question?: string;
	unread: boolean;
	elsewhereOwner?: string;
	elsewhereOffline?: boolean;
	isSubagent: boolean;
	isEphemeral: boolean;
	subagentChild: boolean;
	parentId?: string;
	parentFamilyId?: string;
	depth: number;
	childCount: number;
	error?: string;
	agentPreset?: string;
	nativeCli?: Badges["nativeCliLive"];
	nativeCliConfig?: Badges["nativeCli"];
	botId?: string;
	botName?: string;
	channel?: string;
	readOnly: boolean;
	forkFrom?: Badges["forkFrom"];
	handoffFrom?: Badges["handoffFrom"];
	subagentVerdict?: Badges["subagentVerdict"];
}

export function rowView(row: SessionRow): SessionRowView {
	const badges = row.badges;
	return {
		id: rowId(row),
		familyId: rowFamilyId(row),
		sessionId: row.key.id,
		address: rowAddress(row),
		project: row.project,
		engine: row.key.engine,
		title: row.title,
		displayName: row.displayName,
		firstMessage: row.firstMessage,
		messageCount: row.messageCount,
		modified: row.modified,
		...(row.editedAt !== undefined ? { editedAt: row.editedAt } : {}),
		pinned: row.pinned,
		persisted: row.persisted,
		resident: row.resident,
		isStreaming: row.activity.streaming === true,
		completionPending: row.activity.pending === true,
		hasQuestion: row.activity.question !== undefined,
		...(row.activity.question !== undefined ? { question: row.activity.question } : {}),
		unread: row.activity.unread === true,
		...(row.activity.elsewhere !== undefined ? { elsewhereOwner: row.activity.elsewhere } : {}),
		...(row.activity.elsewhereOffline !== undefined ? { elsewhereOffline: row.activity.elsewhereOffline } : {}),
		isSubagent: rowIsSubagent(row),
		isEphemeral: rowIsEphemeral(row),
		subagentChild: rowIsSubagentChild(row),
		...(rowParentId(row) ? { parentId: rowParentId(row) } : {}),
		...(rowParentFamilyId(row) ? { parentFamilyId: rowParentFamilyId(row) } : {}),
		depth: rowDepth(row),
		childCount: rowChildCount(row),
		...(badges?.error ? { error: badges.error } : {}),
		...(badges?.agentPreset ? { agentPreset: badges.agentPreset } : {}),
		...(badges?.nativeCliLive ? { nativeCli: badges.nativeCliLive } : {}),
		...(badges?.nativeCli ? { nativeCliConfig: badges.nativeCli } : {}),
		...(badges?.botId ? { botId: badges.botId } : {}),
		...(badges?.botName ? { botName: badges.botName } : {}),
		...(badges?.channel ? { channel: badges.channel } : {}),
		readOnly: badges?.readOnly === true,
		...(badges?.forkFrom ? { forkFrom: badges.forkFrom } : {}),
		...(badges?.handoffFrom ? { handoffFrom: badges.handoffFrom } : {}),
	};
}

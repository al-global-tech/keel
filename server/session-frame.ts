import type { ElsewhereRunning, EngineId, ServerMessage } from "../shared/protocol.js";
import type { SessionActivity, SessionKey, SessionLineage, SessionRow } from "../shared/session.js";
import { sameSessionKey, sessionKeyId, sessionKeyOf } from "../shared/session.js";
import { normalizePathKey } from "./client-state.js";
import type { LineageIndex } from "./lineage.js";
import type { ResidencyRegistry } from "./residency.js";
import type { SessionIndex, SessionRecord } from "./session-index.js";

const UUID_FILE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;

export interface SessionFrameInput {
	project: string;

	engine?: EngineId;
	index: SessionIndex;
	residency: ResidencyRegistry;

	lineage?: LineageIndex;

	activity?: (key: SessionKey) => SessionActivity | undefined;

	displayName?: (record: SessionRecord) => string | undefined;

	limit?: number;

	hasMore?: boolean;

	elsewhere?: readonly ElsewhereRunning[];

	requestId?: string;
}

const DEFAULT_DISPLAY_NAME = "新对话";

function lineageOf(lineage: LineageIndex | undefined, key: SessionKey): SessionLineage | undefined {
	if (!lineage) return undefined;
	const parent = lineage.parentOf(key);
	const childCount = lineage.childCount(key);
	if (!parent && childCount === 0) return undefined;
	return {
		...(parent ? { parent } : {}),
		depth: lineage.depthOf(key),
		childCount,
	};
}

function isActiveSessionRow(row: SessionRow): boolean {
	return (
		row.activity.elsewhere !== undefined ||
		Boolean(row.activity.streaming || row.activity.pending || row.activity.question !== undefined)
	);
}

export function buildSessionRows(input: SessionFrameInput): SessionRow[] {

	const records = input.index.list(input.project);
	const lineageIndex = input.lineage ?? input.index.lineage();
	const rows: SessionRow[] = records.map((record) => {
		const activity = input.activity?.(record.key) ?? {};
		const lineage = lineageOf(lineageIndex, record.key);
		const badges = record.badges;
		return {
			key: record.key,
			project: record.project || input.project,
			title: record.title,
			displayName: input.displayName?.(record) ?? (record.title.trim() || DEFAULT_DISPLAY_NAME),
			firstMessage: record.firstMessage ?? "",
			messageCount: record.messageCount,
			modified: record.modified,
			...(record.editedAt !== undefined ? { editedAt: record.editedAt } : {}),
			pinned: Boolean(record.pinned),
			...(record.address ? { address: record.address } : {}),
			persisted: record.persisted,
			...(record.ephemeral ? { ephemeral: true } : {}),
			resident: input.residency.has(record.key),
			activity: { ...activity },
			...(lineage ? { lineage } : {}),
			...(badges ? { badges } : {}),
		};
	});

	if (input.elsewhere && input.elsewhere.length > 0) {
		mergeElsewhere(input, rows);
	}

	if (input.limit === undefined || input.limit < 0) return rows;
	if (input.limit === 0) return [];
	const windowed: SessionRow[] = [];
	let kept = 0;
	for (const row of rows) {

		if (isActiveSessionRow(row) || row.lineage?.parent) {
			windowed.push(row);
		} else if (kept < input.limit) {
			windowed.push(row);
			kept++;
		}
	}
	return windowed;
}

function mergeElsewhere(input: SessionFrameInput, rows: SessionRow[]): void {
	const targetProjectKey = normalizePathKey(input.project);
	const byAddress = new Map<string, SessionRow>();
	const byId = new Map<string, SessionRow>();
	for (const row of rows) {
		byId.set(row.key.id.toLowerCase(), row);
		if (row.address) byAddress.set(normalizePathKey(row.address), row);
	}

	const localHandleIndex = new Map<string, SessionRow>();

	const elsewheres = input.elsewhere ?? [];
	const rowByElsewhere = new Map<ElsewhereRunning, SessionRow>();
	const dedupElsewhere = new Map<string, SessionRow>();

	for (const w of elsewheres) {
		if (!w.cwd || normalizePathKey(w.cwd) !== targetProjectKey) continue;
		const wEngine = w.engine ?? "pi";
		if (input.engine && wEngine !== input.engine) continue;

		const fileKey = w.sessionFile ? normalizePathKey(w.sessionFile) : undefined;
		const fileSid = w.sessionFile ? w.sessionFile.match(UUID_FILE)?.[1]?.toLowerCase() : undefined;

		const matched =
			(fileKey ? byAddress.get(fileKey) : undefined) ??
			(fileSid ? byId.get(fileSid) : undefined) ??
			(w.sessionId ? byId.get(w.sessionId.toLowerCase()) : undefined) ??
			(w.convId && (w.independent || wEngine !== "pi") ? byId.get(w.convId.toLowerCase()) : undefined);

		if (matched) {
			matched.activity = {
				...matched.activity,
				...(w.isStreaming ? { streaming: true } : {}),
				...(w.hasQuestion ? { question: matched.activity.question ?? w.questionTitle ?? "" } : {}),
				...(w.owner ? { elsewhere: w.owner } : {}),
				...(w.ownerOffline ? { elsewhereOffline: true } : {}),
			};
			if (w.channel && !matched.badges?.channel) {
				matched.badges = { ...matched.badges, channel: w.channel };
			}
			if (w.convId) {
				localHandleIndex.set(`${wEngine}\0${w.owner ?? ""}\0${w.convId}`.toLowerCase(), matched);
			}
			rowByElsewhere.set(w, matched);
			continue;
		}

		const dedupKey = w.sessionId
			? `sid:${w.sessionId.toLowerCase()}`
			: w.convId
				? `conv:${wEngine}:${w.owner ?? ""}:${w.convId}`
				: fileKey
					? `file:${fileKey}`
					: undefined;
		const prior = dedupKey ? dedupElsewhere.get(dedupKey) : undefined;
		if (prior) {
			rowByElsewhere.set(w, prior);
			continue;
		}

		const stableId =
			w.sessionId ||
			(fileKey ? fileKey : undefined) ||
			(w.owner && w.convId
				? `elsewhere:${w.owner}:${w.convId}`
				: `elsewhere:${targetProjectKey}:${w.title}:${w.isSubagent ? (w.parentSessionKey?.id ?? w.parentId ?? "") : ""}`);

		const row: SessionRow = {
			key: sessionKeyOf(wEngine, stableId),
			project: w.cwd,
			title: w.title,
			displayName: w.title.trim() || DEFAULT_DISPLAY_NAME,
			firstMessage: "",
			messageCount: 0,
			modified: 0,
			pinned: false,
			persisted: Boolean(w.sessionFile),
			resident: false,
			activity: {
				...(w.isStreaming ? { streaming: true } : {}),
				...(w.hasQuestion ? { question: w.questionTitle ?? "" } : {}),
				...(w.owner ? { elsewhere: w.owner } : {}),
				...(w.ownerOffline ? { elsewhereOffline: true } : {}),
			},
			...(w.sessionFile ? { address: w.sessionFile } : {}),
			...(w.channel ? { badges: { channel: w.channel } } : {}),
		};
		if (dedupKey) dedupElsewhere.set(dedupKey, row);
		if (w.convId) {
			localHandleIndex.set(`${wEngine}\0${w.owner ?? ""}\0${w.convId}`.toLowerCase(), row);
		}
		rows.push(row);
		rowByElsewhere.set(w, row);
	}

	const childCounts = new Map<string, number>();
	for (const [w, row] of rowByElsewhere) {
		if (!w.parentSessionKey && !w.parentId) continue;
		let parentRow: SessionRow | undefined;
		if (w.parentSessionKey) {
			parentRow = rows.find((r) => sameSessionKey(r.key, w.parentSessionKey));
		}
		if (!parentRow && w.parentId) {
			parentRow = localHandleIndex.get(`${w.engine ?? "pi"}\0${w.owner ?? ""}\0${w.parentId}`.toLowerCase());
			if (!parentRow) parentRow = byId.get(w.parentId.toLowerCase());
		}
		if (parentRow && parentRow !== row) {
			row.lineage = {
				parent: parentRow.key,
				depth: 1 + (parentRow.lineage?.depth ?? 0),
				childCount: row.lineage?.childCount ?? 0,
			};
		} else if (row.lineage?.parent && !rows.some((r) => sameSessionKey(r.key, row.lineage?.parent))) {

			const { parent: _unreachable, ...rest } = row.lineage;
			row.lineage = { ...rest, depth: 0 };
		}
	}
	for (const r of rows) {
		const pid = r.lineage?.parent?.id;
		if (pid && rows.some((p) => p.key.id === pid)) childCounts.set(pid, (childCounts.get(pid) ?? 0) + 1);
	}
	for (const r of rows) {
		const extra = childCounts.get(r.key.id) ?? 0;
		if (extra > (r.lineage?.childCount ?? 0)) {
			r.lineage = { ...(r.lineage ?? { depth: 0 }), childCount: extra };
		}
	}
}

export function emitSessionFrame(host: { send(message: ServerMessage): void }, input: SessionFrameInput): SessionRow[] {
	const rows = buildSessionRows(input);
	host.send({
		type: "session_rows",
		project: input.project,
		rows,
		...(input.hasMore ? { hasMore: true } : {}),
		...(input.requestId !== undefined ? { requestId: input.requestId } : {}),
	});
	return rows;
}

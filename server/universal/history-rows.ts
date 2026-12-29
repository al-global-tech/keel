import type { SessionSummary } from "../../shared/protocol.js";

export interface HistoryRowSource {
	id: string;
	title: string;
	updatedAt: number;

	editedAt?: number;
	pinned?: boolean;
	firstMessage: string;
	messageCount: number;
	displayName: string;
}

export interface HistoryRowsPage {
	rows: SessionSummary[];
	hasMore: boolean;
}

const EMPTY_SENT: ReadonlySet<string> = new Set();

export function historyRowsPage(
	sources: readonly HistoryRowSource[],
	targetCwd: string,
	limit: number,
): HistoryRowsPage {
	const rows: SessionSummary[] = sources.map((c) => ({
		path: c.id,
		sessionId: c.id,

		cwd: targetCwd,
		name: c.title,
		displayName: c.displayName,
		firstMessage: c.firstMessage,
		messageCount: c.messageCount,
		modified: c.updatedAt,
		...(c.editedAt ? { editedAt: c.editedAt } : {}),
		pinned: Boolean(c.pinned),
	}));
	return { rows: rows.slice(0, limit), hasMore: rows.length > limit };
}


import type { UiMessage } from "./types";

export const COMPACTION_PREVIEW_TURNS_DEFAULT = 0;
export const COMPACTION_PREVIEW_TURNS_MAX = 100;

export function normalizeCompactionPreviewTurns(value: unknown): number {
	if (value === null || value === undefined || value === "") return COMPACTION_PREVIEW_TURNS_DEFAULT;
	const n = Math.floor(Number(value));
	if (!Number.isFinite(n)) return COMPACTION_PREVIEW_TURNS_DEFAULT;
	return Math.min(COMPACTION_PREVIEW_TURNS_MAX, Math.max(0, n));
}

export function selectCompactionPreviewMessages(
	messages: readonly UiMessage[],
	turns: number,
	excludedIds: ReadonlySet<string> = new Set(),
): UiMessage[] {
	const count = normalizeCompactionPreviewTurns(turns);
	if (count === 0) return [];

	const userIndices: number[] = [];
	for (let i = 0; i < messages.length; i++) {
		if (messages[i].role === "user") userIndices.push(i);
	}
	if (userIndices.length === 0) return [];

	const start = userIndices[Math.max(0, userIndices.length - count)];
	return messages.slice(start).filter((message) => !excludedIds.has(message.id));
}

export function insertCompactionPreviewMessages(
	visibleMessages: readonly UiMessage[],
	previewMessages: readonly UiMessage[],
	compactionId: string,
): readonly UiMessage[] {
	if (previewMessages.length === 0) return visibleMessages;
	const compactionIndex = visibleMessages.findIndex((message) => message.id === compactionId);
	if (compactionIndex < 0) return visibleMessages;

	return [
		...visibleMessages.slice(0, compactionIndex + 1),
		...previewMessages,
		...visibleMessages.slice(compactionIndex + 1),
	];
}

export const TRANSCRIPT_SCHEMA_VERSION = 1;

export interface TranscriptHeader {
	readonly type: "header";
	readonly schemaVersion: number;
	readonly sessionId: string;
	readonly cwd?: string;
	readonly parentSession?: string;
	readonly createdAt: number;
}

export interface TranscriptMessageEntry<TMessage = unknown> {
	readonly type: "message";
	readonly id: string;
	readonly parentId: string | null;
	readonly message: TMessage;
	readonly timestamp: number;
}

export interface TranscriptCompactionEntry {
	readonly type: "compaction";
	readonly id: string;
	readonly parentId: string | null;
	readonly summary: string;

	readonly keepFromId: string | null;
	readonly timestamp: number;
}

export interface TranscriptCustomEntry {
	readonly type: "custom";
	readonly id: string;
	readonly parentId: string | null;
	readonly customType: string;
	readonly data: unknown;
	readonly timestamp: number;
}

export type TranscriptEntry<TMessage = unknown> =
	TranscriptMessageEntry<TMessage> | TranscriptCompactionEntry | TranscriptCustomEntry;

export function isTranscriptMessageEntry<TMessage>(
	entry: TranscriptEntry<TMessage>,
): entry is TranscriptMessageEntry<TMessage> {
	return entry.type === "message";
}

export function isSupportedTranscriptHeader(value: unknown): value is TranscriptHeader {
	if (!value || typeof value !== "object") return false;
	const record = value as Record<string, unknown>;
	return record.type === "header" && record.schemaVersion === TRANSCRIPT_SCHEMA_VERSION;
}

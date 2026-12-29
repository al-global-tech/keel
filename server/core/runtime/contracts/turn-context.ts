export interface TurnContextNote {

	key: string;

	text: string;
}

export function turnContextKey(text: string): string {

	let hash = 0x811c9dc5;
	for (let i = 0; i < text.length; i += 1) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return `ctx-${hash.toString(16)}-${text.length}`;
}

export function turnContextNoteOf(text: string | undefined | null): TurnContextNote | undefined {
	const trimmed = typeof text === "string" ? text.trim() : "";
	if (!trimmed) return undefined;
	return { key: turnContextKey(trimmed), text: trimmed };
}

export function shouldDeliverTurnContext(
	lastKey: string | undefined,
	note: TurnContextNote | undefined,
): note is TurnContextNote {
	return Boolean(note) && note!.key !== lastKey;
}

export class TurnContextLedger {
	private readonly lastKeys = new Map<string, string>();

	noteFor(conversationId: string, text: string | undefined | null): TurnContextNote | undefined {
		const note = turnContextNoteOf(text);
		if (!note) {
			this.lastKeys.delete(conversationId);
			return undefined;
		}
		return shouldDeliverTurnContext(this.lastKeys.get(conversationId), note) ? note : undefined;
	}

	commit(conversationId: string, note: TurnContextNote | undefined): void {
		if (note) this.lastKeys.set(conversationId, note.key);
	}
}

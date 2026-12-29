import type { CoreMessage } from "../transport/types.js";
import type { TranscriptCompactionEntry, TranscriptEntry, TranscriptMessageEntry } from "./transcript.js";

export const COMPACTION_SUMMARY_PREFIX = "[Conversation Summary]\n";

export function projectMessages(branch: readonly TranscriptEntry[]): CoreMessage[] {
	let lastCompactIdx = -1;
	for (let i = branch.length - 1; i >= 0; i--) {
		if (branch[i]!.type === "compaction") {
			lastCompactIdx = i;
			break;
		}
	}

	const messagesOf = (entries: readonly TranscriptEntry[]): CoreMessage[] =>
		entries.filter((e): e is TranscriptMessageEntry => e.type === "message").map((e) => e.message);

	if (lastCompactIdx < 0) return messagesOf(branch);

	const compact = branch[lastCompactIdx] as TranscriptCompactionEntry;
	const out: CoreMessage[] = [
		{ role: "user", content: `${COMPACTION_SUMMARY_PREFIX}${compact.summary}`, timestamp: compact.timestamp },
	];

	if (compact.keepFromId) {

		const keepStart = branch.findIndex((e, idx) => idx < lastCompactIdx && e.id === compact.keepFromId);
		if (keepStart >= 0) out.push(...messagesOf(branch.slice(keepStart, lastCompactIdx)));
	}

	out.push(...messagesOf(branch.slice(lastCompactIdx + 1)));
	return out;
}

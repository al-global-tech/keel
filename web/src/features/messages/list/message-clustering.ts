import type { UiContentBlock, UiMessage } from "../../../types";
import { asText } from "../../../components/Message";
import { isInlineToolContinueMessage } from "../../../components/InlineToolCard";
import { reviewFoldKind } from "../../../goal-review-fold";
import { estimateContentHeight } from "../../../lazy-window";

export interface StreamKeyTracker {
	convKey: string;
	pending: { index: number; streamKey: string } | null;
	finalizedMap: Map<string, string>;
}

export function syncStreamRenderKeys(
	tracker: StreamKeyTracker,
	convKey: string,
	persistedMessages: readonly Pick<UiMessage, "id" | "role">[],
	streamingMessage: Pick<UiMessage, "id" | "role"> | null | undefined,
	onTransferred?: (fromStreamKey: string, toMessageId: string) => void,
): ReadonlyMap<string, string> {
	if (tracker.convKey !== convKey) {
		tracker.convKey = convKey;
		tracker.pending = null;
		tracker.finalizedMap.clear();
	}
	if (tracker.pending && streamingMessage?.id !== tracker.pending.streamKey) {
		const { index, streamKey } = tracker.pending;
		for (let i = Math.max(0, index); i < persistedMessages.length; i++) {
			const candidate = persistedMessages[i];
			if (candidate.role === "assistant" && !tracker.finalizedMap.has(candidate.id)) {
				tracker.finalizedMap.set(candidate.id, streamKey);
				onTransferred?.(streamKey, candidate.id);
				break;
			}
		}
		tracker.pending = null;
	}
	if (streamingMessage && tracker.pending?.streamKey !== streamingMessage.id) {
		tracker.pending = { index: persistedMessages.length, streamKey: streamingMessage.id };
	}
	return tracker.finalizedMap;
}

function hasMeaningfulText(m: UiMessage): boolean {
	if (!Array.isArray(m.content)) return false;
	return m.content.some((b) => {
		const t = asText(b);
		return t && t.text.trim().length > 0;
	});
}

export function isPureToolMessage(m: UiMessage): boolean {
	if (m.role && m.role !== "assistant") return false;
	if (m.customType) return false;
	if (!Array.isArray(m.content) || m.content.length === 0) return false;
	if (hasMeaningfulText(m)) return false;
	return m.content.some((b) => b.type === "toolCall" || b.type === "thinking");
}

function isAssistantFlowMessage(m: UiMessage): boolean {
	if (m.customType) return false;
	return m.role === "assistant" || !m.role;
}

export type MessageClusterItem =
	| {
			type: "single";
			message: UiMessage;

			range?: BlockRange;

			estimatePx?: number;
	  }
	| { type: "tool_cluster"; id: string; messages: UiMessage[] };

export interface BlockRange {
	start: number;
	end: number;
}

export function sliceOf(message: UiMessage, blockRange?: BlockRange) {
	return {
		blocks: blockRange ? message.content.slice(blockRange.start, blockRange.end) : message.content,
		start: blockRange?.start ?? 0,
		isTail: !blockRange || blockRange.end >= message.content.length,
	};
}

export const MAX_ITEM_BLOCKS = 40;
export const MAX_ITEM_CHARS = 60_000;

export function singleItemId(item: { message: UiMessage; range?: BlockRange }): string {

	return item.range && item.range.start > 0 ? `${item.message.id}#${item.range.start}` : item.message.id;
}

export interface ClusterOptions {
	mergeTurns?: boolean;

	splitOversized?: boolean;
}

function blockChars(b: UiContentBlock): number {
	const rec = b as Record<string, unknown>;
	let n = 0;
	for (const k of ["text", "thinking", "argumentsText", "output", "command"]) {
		const v = rec[k];
		if (typeof v === "string") n += v.length;
	}
	return n;
}

interface Slice extends BlockRange {
	chars: number;
}

function sliceRanges(content: readonly UiContentBlock[]): Slice[] {
	const out: Slice[] = [];
	let start = 0;
	let chars = 0;
	for (let i = 0; i < content.length; i++) {
		chars += blockChars(content[i]);
		const blocks = i - start + 1;
		const last = i === content.length - 1;
		if (!last && (blocks >= MAX_ITEM_BLOCKS || chars >= MAX_ITEM_CHARS)) {
			out.push({ start, end: i + 1, chars });
			start = i + 1;
			chars = 0;
		}
	}
	if (out.length === 0) return [{ start: 0, end: content.length, chars }];
	out.push({ start, end: content.length, chars });
	return out;
}

interface Unit {
	message: UiMessage;
	range?: BlockRange;
	estimatePx?: number;
}

function expandOversized(list: readonly UiMessage[], split: boolean): Unit[] {
	if (!split) return list.map((message) => ({ message }));
	const out: Unit[] = [];
	for (const message of list) {
		const content = Array.isArray(message.content) ? message.content : [];
		if (message.role !== "assistant" || content.length <= 1) {
			out.push({ message });
			continue;
		}
		const ranges = sliceRanges(content);
		if (ranges.length <= 1) {
			out.push({ message });
			continue;
		}
		for (const { start, end, chars } of ranges) {
			out.push({ message, range: { start, end }, estimatePx: estimateContentHeight(end - start, chars) });
		}
	}
	return out;
}

export function clusterMessages(list: readonly UiMessage[], opts?: ClusterOptions): MessageClusterItem[] {
	const mergeTurns = !!opts?.mergeTurns;
	const units = expandOversized(list, opts?.splitOversized !== false);
	const out: MessageClusterItem[] = [];
	let currentCluster: { type: "tool_cluster"; id: string; messages: UiMessage[] } | null = null;

	for (let i = 0; i < units.length; i++) {
		const { message: m, range } = units[i];
		if (m.role === "system" || m.role === "toolResult" || isInlineToolContinueMessage(m)) continue;

		if (range) {
			currentCluster = null;
			out.push({ type: "single", message: m, range, estimatePx: units[i].estimatePx });
			continue;
		}
		const fold = reviewFoldKind(m);

		const isAssistantCandidate = isAssistantFlowMessage(m);
		const pureTool = isPureToolMessage(m);
		const isTrailingStreamCandidate =
			!pureTool && !!currentCluster && isAssistantCandidate && !fold && i === units.length - 1 && !hasMeaningfulText(m);

		const joinsCluster = fold ? false : mergeTurns ? isAssistantCandidate : pureTool || isTrailingStreamCandidate;

		if (joinsCluster) {
			if (!currentCluster) {
				currentCluster = { type: "tool_cluster", id: `cluster-${m.id}`, messages: [m] };
				out.push(currentCluster);
			} else {
				currentCluster.messages.push(m);
			}
		} else {
			currentCluster = null;
			out.push({ type: "single", message: m });
		}
	}
	return out;
}

export function estimateClusterHeight(messages: readonly UiMessage[], merged = false): number {
	if (merged) return Math.max(48, Math.ceil(messages.length / 4) * 30);
	return Math.max(48, messages.length * 52);
}

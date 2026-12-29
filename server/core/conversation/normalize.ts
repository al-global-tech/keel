import { LIMITS, emptyDropped, type Block, type DroppedCount, type MessageRecord } from "./types.js";
import type { EngineCapability } from "./types.js";

export interface NormalizeResult {
	messages: MessageRecord[];
	dropped: DroppedCount;
}

function isToolCall(block: Block): block is Extract<Block, { type: "toolCall" }> {
	return block.type === "toolCall" && typeof (block as { id?: unknown }).id === "string";
}

function isToolResultBlock(block: Block): block is Extract<Block, { type: "toolResult" }> {
	return block.type === "toolResult" && typeof (block as { callId?: unknown }).callId === "string";
}

export function ensureMonotonic(messages: readonly MessageRecord[]): MessageRecord[] {
	let last = 0;
	return messages.map((message) => {
		const at = message.at > last ? message.at : last + 1;
		last = at;
		return at === message.at ? message : { ...message, at };
	});
}

export function dropUnsupported(
	messages: readonly MessageRecord[],
	blocks: EngineCapability["blocks"],
): NormalizeResult {
	const dropped = emptyDropped();
	const out: MessageRecord[] = [];
	const dropToolCalls = blocks.toolCall === false;
	const dropToolResults = blocks.toolResult === false;
	const dropThinking = blocks.thinking === false;
	const dropImages = blocks.image === false;
	for (const message of messages) {
		let keepMessage = true;
		const kept: Block[] = [];
		for (const block of message.blocks) {
			if (dropThinking && block.type === "thinking") {
				dropped.thinking += 1;
				continue;
			}
			if (dropImages && block.type === "image") {
				dropped.images += 1;
				continue;
			}
			if (dropToolCalls && isToolCall(block)) {
				dropped.toolCalls += 1;
				keepMessage = false;
				continue;
			}
			if (dropToolResults && isToolResultBlock(block)) {
				dropped.toolResults += 1;
				keepMessage = false;
				continue;
			}
			kept.push(block);
		}
		if (!keepMessage || kept.length === 0) continue;
		out.push(kept.length === message.blocks.length ? message : { ...message, blocks: kept });
	}
	return { messages: out, dropped };
}

export function repairToolPairs(messages: readonly MessageRecord[]): NormalizeResult {
	const dropped = emptyDropped();
	const called = new Set<string>();
	for (const message of messages) for (const block of message.blocks) if (isToolCall(block)) called.add(block.id);

	const out: MessageRecord[] = [];
	const satisfied = new Set<string>();
	for (const message of messages) {
		const results = message.blocks.filter(isToolResultBlock);
		if (results.length > 0 && message.role === "tool") {
			const keep = results.filter((block) => called.has(block.callId));
			if (keep.length === 0) {
				dropped.toolResults += results.length;
				continue;
			}
			for (const block of keep) satisfied.add(block.callId);
			if (keep.length !== results.length) {
				dropped.toolResults += results.length - keep.length;
				const kept = message.blocks.filter((block) => !isToolResultBlock(block) || called.has(block.callId));
				out.push({ ...message, blocks: kept });
				continue;
			}
		}
		out.push(message);
	}

	const last = out[out.length - 1];
	let cursor = last?.at ?? 0;
	for (const callId of called) {
		if (satisfied.has(callId)) continue;
		out.push({
			id: `stub-${callId}`,
			role: "tool",
			at: (cursor += 1),
			toolCallId: callId,
			blocks: [
				{ type: "toolResult", callId },
				{ type: "text", text: "[call cut off]" },
			],
		});
	}
	return { messages: out, dropped };
}

export function capContent(messages: readonly MessageRecord[]): NormalizeResult {
	const dropped = emptyDropped();
	const capped: MessageRecord[] = [];
	for (const message of messages) {
		const blocks: Block[] = [];
		for (const block of message.blocks) {
			if (block.type === "image" && (block as { dataUrl?: unknown }).dataUrl !== undefined) {

				const { mimeType } = block as { mimeType?: string };
				dropped.images += 1;
				blocks.push({ type: "image", ...(mimeType ? { mimeType } : {}) });
				continue;
			}
			if (block.type === "text" && typeof (block as { text?: unknown }).text === "string") {
				const text = (block as { text: string }).text;
				if (text.length > LIMITS.toolResultChars) {
					blocks.push({ type: "text", text: `${text.slice(0, LIMITS.toolResultChars)}…`, truncated: true });
					continue;
				}
			}
			blocks.push(block);
		}
		capped.push(blocks.length === message.blocks.length ? message : { ...message, blocks });
	}
	if (capped.length > LIMITS.messages) {
		const kept = capped.slice(-LIMITS.messages);
		return { messages: kept, dropped };
	}
	return { messages: capped, dropped };
}

function mergeDropped(into: DroppedCount, from: DroppedCount): void {
	into.thinking += from.thinking;
	into.toolCalls += from.toolCalls;
	into.toolResults += from.toolResults;
	into.images += from.images;
}

export function prepareForTarget(
	messages: readonly MessageRecord[],
	capabilities: EngineCapability["blocks"],
): NormalizeResult {
	const dropped = emptyDropped();
	const capabilityPass = dropUnsupported(messages, capabilities);
	mergeDropped(dropped, capabilityPass.dropped);
	const pairPass = repairToolPairs(capabilityPass.messages);
	mergeDropped(dropped, pairPass.dropped);
	const capPass = capContent(pairPass.messages);
	mergeDropped(dropped, capPass.dropped);
	return { messages: ensureMonotonic(capPass.messages), dropped };
}

import type { HostToolPorts } from "../contracts/host-tools.js";
import type { Conversation } from "../kernel/conversation/index.js";
import { markQueuedCompaction } from "./session-compaction.js";

export interface ManualCompactionRequest {

	instructions: string;
	focus: string;
	keepRecentTokens?: number;
	summary?: string;

	resume?: boolean;

	restored?: boolean;
}

export interface PendingCheckpointStorePort {
	save(file: string, request: ManualCompactionRequest): void | Promise<void>;

	take(file: string): ManualCompactionRequest | undefined;
	clear(file: string): void;
}

const pending = new WeakMap<Conversation, ManualCompactionRequest>();

function sessionFileOf(conv: Conversation): string | undefined {
	const file = conv.meta.sessionFile;
	return typeof file === "string" && file ? file : undefined;
}

function persist(conv: Conversation, request: ManualCompactionRequest, store?: PendingCheckpointStorePort): void {
	const file = sessionFileOf(conv);
	if (!file || !store) return;
	try {
		void Promise.resolve(store.save(file, request)).catch(() => {});
	} catch {

	}
}

function forget(conv: Conversation, store?: PendingCheckpointStorePort): void {
	const file = sessionFileOf(conv);
	if (!file || !store) return;
	try {
		store.clear(file);
	} catch {

	}
}

export function requestManualCompaction(
	conv: Conversation,
	request: ManualCompactionRequest,
	store?: PendingCheckpointStorePort,
): void {
	pending.set(conv, request);
	markQueuedCompaction(conv, "manual");
	persist(conv, request, store);
}

export function restoreManualCompaction(
	conv: Conversation,
	file: string | undefined,
	store?: PendingCheckpointStorePort,
): ManualCompactionRequest | undefined {
	if (!file || !store) return undefined;
	let request: ManualCompactionRequest | undefined;
	try {
		request = store.take(file);
	} catch {
		return undefined;
	}
	if (!request) return undefined;
	const restored: ManualCompactionRequest = { ...request, restored: true };
	pending.set(conv, restored);
	return restored;
}

export function restorePendingCheckpointNotice(
	conv: Conversation,
	file: string | undefined,
	store?: PendingCheckpointStorePort,
): { text: string; textEn: string } | null {
	if (!restoreManualCompaction(conv, file, store)) return null;
	return {
		text: "上次登记的上下文压缩还没执行，将在本轮结束后补做",
		textEn: "The compaction registered earlier never ran; it will be applied after the next turn",
	};
}

export function hasManualCompaction(conv: Conversation): boolean {
	return pending.has(conv);
}

export function peekManualCompaction(conv: Conversation): ManualCompactionRequest | undefined {
	return pending.get(conv);
}

export function takePendingCheckpoint(conv: Conversation, store?: PendingCheckpointStorePort): string | undefined {
	const request = pending.get(conv);
	if (!request?.summary) return undefined;
	pending.delete(conv);
	forget(conv, store);
	return request.summary;
}

export function clearManualCompaction(conv: Conversation, store?: PendingCheckpointStorePort): boolean {
	pending.delete(conv);
	forget(conv, store);
	if (conv.compaction?.phase !== "queued") return false;
	return conv.setCompaction(null);
}

export function estimateContextStats(messages: readonly unknown[]): { messageCount: number; estimatedTokens: number } {
	let chars = 0;
	for (const message of messages) {
		const content = (message as { content?: unknown })?.content;
		if (typeof content === "string") {
			chars += content.length;
			continue;
		}
		if (!Array.isArray(content)) continue;
		for (const block of content) {
			const b = block as { text?: unknown; thinking?: unknown; arguments?: unknown } | null;
			if (typeof b?.text === "string") chars += b.text.length;
			else if (typeof b?.thinking === "string") chars += b.thinking.length;
			else if (b?.arguments !== undefined) {
				try {
					chars += JSON.stringify(b.arguments)?.length ?? 0;
				} catch {

				}
			}
		}
	}
	return { messageCount: messages.length, estimatedTokens: Math.ceil(chars / 4) };
}

export function compactContextToolsOf(input: {
	hostTools?: HostToolPorts;
	conv: Conversation;
	isBotFace: boolean;
	lang(): string;
	messages(): readonly unknown[];
	pendingCheckpoint?: PendingCheckpointStorePort;
}): unknown[] {
	const make = input.hostTools?.compactContext;
	if (!make || input.isBotFace) return [];
	const tool = make(
		{
			clientId: input.conv.meta.clientId,
			cwd: input.conv.meta.cwd,
			conversationId: input.conv.id,
			sessionFile: () => input.conv.meta.sessionFile,
			lang: input.lang,
		},
		{
			stats: () => estimateContextStats(input.messages()),
			enqueue: (request) => requestManualCompaction(input.conv, request, input.pendingCheckpoint),
		},
	);
	return tool ? [tool] : [];
}

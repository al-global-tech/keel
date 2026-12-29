import type { Conversation, ConversationCompaction } from "../kernel/conversation/index.js";

type CompactionEvent =
	{ type: "compaction_start"; reason?: string } | { type: "compaction_end"; reason?: string; aborted?: boolean };

function isCompactionEvent(event: unknown): event is CompactionEvent {
	if (!event || typeof event !== "object") return false;
	const type = (event as { type?: unknown }).type;
	return type === "compaction_start" || type === "compaction_end";
}

function reasonOf(event: CompactionEvent): string {
	const reason = typeof event.reason === "string" && event.reason.trim() ? event.reason.trim() : "manual";
	return reason;
}

export function applySessionCompactionEvent(conv: Conversation, event: unknown, now = Date.now()): boolean {
	if (!isCompactionEvent(event)) return false;
	if (event.type === "compaction_start") {

		const previous = conv.compaction;
		const startedAt = previous?.phase === "running" ? previous.startedAt : now;
		return conv.setCompaction({ reason: reasonOf(event), startedAt, phase: "running" });
	}
	return conv.setCompaction(null);
}

export function markQueuedCompaction(conv: Conversation, reason = "manual", now = Date.now()): boolean {
	return conv.setCompaction({ reason, startedAt: now, phase: "queued" });
}

export type CompactionMark = Pick<ConversationCompaction, "reason" | "startedAt">;

export interface CompactionMarkerPort {

	mark(file: string, state: CompactionMark): void | Promise<void>;

	finish(file: string): void;

	consume(file: string): CompactionMark | undefined;
}

export function interruptedCompactionNotice(
	marker: CompactionMarkerPort | undefined,
	file: string | undefined,
): { type: "notice"; level: "warning"; text: string; textEn: string } | null {
	const interrupted = marker?.consume(file ?? "");
	if (!interrupted) return null;
	return {
		type: "notice",
		level: "warning",
		text: `上次的上下文压缩被中断（${interrupted.reason}），已重新打开会话`,
		textEn: `The previous context compaction was interrupted (${interrupted.reason}); the session was reopened`,
	};
}

export function applyQueueUpdateEvent(conv: Conversation, event: unknown): boolean {
	const e = event as { type?: string; steering?: readonly string[]; followUp?: readonly string[] };
	if (e?.type !== "queue_update") return false;
	conv.queues.reconcile("steer", e.steering ?? []);
	conv.queues.reconcile("followUp", e.followUp ?? []);
	return true;
}

export function applySessionRetryEvent(conv: Conversation, event: unknown): boolean {
	if (!event || typeof event !== "object") return false;
	const e = event as {
		type?: unknown;
		attempt?: unknown;
		maxAttempts?: unknown;
		delayMs?: unknown;
		errorMessage?: unknown;
	};
	if (e.type === "auto_retry_start") {
		return conv.setRetry({
			attempt: typeof e.attempt === "number" && Number.isFinite(e.attempt) ? e.attempt : 1,
			maxAttempts: typeof e.maxAttempts === "number" && Number.isFinite(e.maxAttempts) ? e.maxAttempts : 0,
			delayMs: typeof e.delayMs === "number" && Number.isFinite(e.delayMs) ? e.delayMs : 0,
			errorMessage: typeof e.errorMessage === "string" ? e.errorMessage : "",
		});
	}
	if (e.type === "auto_retry_end") {
		return conv.setRetry(null);
	}
	return false;
}

export function subscribeSessionCompactionAndRetry(opts: {
	session: { subscribe?: (listener: (event: unknown) => void) => () => void };
	conv: Conversation;
	sessionFile?: string;
	compactionMarker?: {
		mark: (sessionFile: string, state: import("../kernel/conversation/index.js").ConversationCompaction) => unknown;
		finish: (sessionFile: string) => void;
	};
	trackToolEvent: (event: unknown) => void;
	requestPublish: () => void;
	requestOwnerPublish: () => void;
	drainParkedPrompts: () => void;
}): (() => void) | undefined {
	return opts.session.subscribe?.((event) => {
		opts.trackToolEvent(event);
		if (applyQueueUpdateEvent(opts.conv, event)) return void opts.requestPublish();
		if (applySessionRetryEvent(opts.conv, event)) return void opts.requestOwnerPublish();
		if (!applySessionCompactionEvent(opts.conv, event)) return;
		if (opts.conv.compaction && opts.compactionMarker && opts.sessionFile) {
			void Promise.resolve(opts.compactionMarker.mark(opts.sessionFile, opts.conv.compaction)).catch(() => {});
		} else if (!opts.conv.compaction && opts.compactionMarker && opts.sessionFile) {
			opts.compactionMarker.finish(opts.sessionFile);
		}
		opts.requestPublish();
		if (!opts.conv.compaction) opts.drainParkedPrompts();
	});
}

export function bindSessionFileWithNotice(
	registry: {
		bindSessionFile: (id: string, file: string) => string | undefined;
		get: (id: string) => Conversation | undefined;
	},
	transport: { isClosed: () => boolean; send: (msg: import("../../../../shared/protocol.js").ServerMessage) => void },
	conv: Conversation,
	sessionFile: string,
): void {

	const displaced = registry.bindSessionFile(conv.id, sessionFile);
	const previous = displaced ? registry.get(displaced) : undefined;
	if (!previous || transport.isClosed()) return;
	transport.send({
		type: "notice",
		level: "warning",
		text: `对话「${previous.meta.title}」的转录已交给「${conv.meta.title}」持有（同一份转录只允许一个持有者）`,
		textEn: `The transcript of "${previous.meta.title}" is now held by "${conv.meta.title}" (one holder per transcript)`,
	});
}

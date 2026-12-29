import { randomUUID } from "node:crypto";
import type { UiMessage } from "../../shared/protocol.js";
import type { AgentCompactionSummaryChunk, AgentCompactionUpdate } from "./driver-base.js";
import type { ActiveUniversalTurn } from "./turn-plan.js";
import type { UniversalConversation, UniversalConversationStats } from "./universal-types.js";

export interface CompactionOpsHost {
	activeTurn(conversationId: string): ActiveUniversalTurn | undefined;
	ensureStats(conv: UniversalConversation): UniversalConversationStats;
	flushSnapshot(): void;
	notice(level: "info" | "warning" | "error", text: string, textEn: string): void;
	flushAssistantStretch(turn: ActiveUniversalTurn): void;
	queueWrite(cwd: string, conv: UniversalConversation): void;
	currentModel(): string;
}

export function handleUniversalCompactionUpdate(
	host: CompactionOpsHost,
	turn: ActiveUniversalTurn,
	update: AgentCompactionUpdate,
): void {
	if (!update.compactionId) return;
	const status = update.status;
	if (status === "in_progress") {
		startUniversalCompaction(host, turn, update.compactionId, update.summary);
		return;
	}
	if (status === "completed" || status === "failed" || status === "cancelled") {
		finishUniversalCompaction(host, turn, update.compactionId, status, update.summary, update.error);
	}
}

export function handleUniversalCompactionSummaryChunk(
	host: CompactionOpsHost,
	turn: ActiveUniversalTurn,
	chunk: AgentCompactionSummaryChunk,
): void {
	if (!chunk.compactionId || !chunk.text) return;

	if (turn.compaction?.id !== chunk.compactionId) startUniversalCompaction(host, turn, chunk.compactionId);
	const state = turn.compaction;
	if (state?.id === chunk.compactionId) state.summary += chunk.text;
}

export function startUniversalCompaction(
	host: CompactionOpsHost,
	turn: ActiveUniversalTurn,
	compactionId: string,
	summary?: string,
): void {
	if (host.activeTurn(turn.conv.id) !== turn) return;
	if (turn.compaction?.id === compactionId) {
		if (summary) turn.compaction.summary = summary;
		return;
	}
	const stats = host.ensureStats(turn.conv);
	const tokens = stats.contextUsage.tokens;
	const percent = stats.contextUsage.percent;
	const reason = turn.manualCompact ? "manual" : percent !== null && percent >= 100 ? "overflow" : "threshold";
	const compaction = {
		id: compactionId,
		reason,
		startedAt: Date.now(),
		summary: summary ?? "",
		...(typeof tokens === "number" && Number.isFinite(tokens) ? { tokensBefore: tokens } : {}),
	} satisfies NonNullable<ActiveUniversalTurn["compaction"]>;
	turn.compaction = compaction;
	host.flushSnapshot();
}

export function finishUniversalCompaction(
	host: CompactionOpsHost,
	turn: ActiveUniversalTurn,
	compactionId: string,
	status: "completed" | "failed" | "cancelled",
	summary?: string,
	error?: string,
): void {
	const live = host.activeTurn(turn.conv.id) === turn;
	const state = turn.compaction?.id === compactionId ? turn.compaction : undefined;
	const text = (summary ?? "").trim() || state?.summary.trim() || "";
	const tokensBefore = state?.tokensBefore;
	if (turn.compaction?.id === compactionId) turn.compaction = undefined;

	if (status === "failed") {
		const detail = (error ?? "").trim();
		host.notice("error", `压缩失败${detail ? `：${detail}` : ""}`, `Compaction failed${detail ? `: ${detail}` : ""}`);
		host.flushSnapshot();
		return;
	}
	if (status === "cancelled") {
		host.notice("info", "压缩已取消", "Compaction cancelled");
		host.flushSnapshot();
		return;
	}
	if (!text) {
		host.flushSnapshot();
		return;
	}

	const cardId = `c-${compactionId}`;
	if (turn.conv.messages.some((m) => m.id === cardId)) {

		host.flushSnapshot();
		return;
	}
	const card: UiMessage = {
		id: cardId,
		role: "compactionSummary",
		content: [{ type: "text", text }],
		timestamp: Date.now(),
		...(tokensBefore !== undefined ? { tokensBefore } : {}),

		historyAvailable: false,
	};

	if (live) host.flushAssistantStretch(turn);
	turn.conv.messages.push(card);
	if (live) {
		const now = Date.now();
		turn.streamingMessage = {
			id: `a-${now}-${randomUUID()}`,
			role: "assistant",
			content: [],
			timestamp: now,
			model: host.currentModel(),
		};
	}
	if (!turn.conv.isEphemeral) host.queueWrite(turn.cwd, turn.conv);
	host.flushSnapshot();
}

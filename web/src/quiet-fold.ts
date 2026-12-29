import type { UiMessage } from "./types";
import { asBash, asText, asThinking, asToolCall, parseCollabMessage } from "./components/Message";
import { resolveAgentBotDraftDetail } from "./components/BotDraftInlineCard";
import { isInlineToolContinueMessage } from "./components/InlineToolCard";
import { resolvePresentArgs } from "./present-items";
import { AGENT_BOT_TOOL_NAME, PRESENT_FILES_TOOL_NAME } from "./transcript-cards.js";
import { BG_TASK_NOTIFICATION_TYPE } from "./bg-task-notification";
import { bgTaskEntriesFromMessage } from "./bg-task-registry";
import type { MessageClusterItem } from "./components/MessageList";

export interface QuietFoldItem {
	type: "quiet_fold";
	id: string;
	messages: UiMessage[];
}

export type QuietItem = MessageClusterItem | QuietFoldItem;

export interface QuietFoldOptions {

	streamingId?: string | null;

	keepIds?: ReadonlySet<string>;

	toolResults?: ReadonlyMap<string, UiMessage>;
}

export interface QuietFoldSummary {
	total: number;
	thinking: number;
	tools: number;
	bash: number;
	collab: number;
	other: number;
}

function textOf(m: UiMessage): string {
	if (!Array.isArray(m.content)) return "";
	for (const b of m.content) {
		const t = asText(b);
		if (t && t.text.trim().length > 0) return t.text;
	}
	return "";
}

export function hasQuietText(m: UiMessage): boolean {
	return textOf(m) !== "";
}

function collabOf(m: UiMessage) {
	if (m.role !== "user") return null;
	const text = textOf(m);
	if (!text) return null;
	return parseCollabMessage(text);
}

export function isQuietCollabNotice(m: UiMessage): boolean {
	return collabOf(m)?.isNotice === true;
}

export function isQuietCollabBody(m: UiMessage): boolean {
	const c = collabOf(m);
	return !!c && !c.isNotice;
}

const QUIET_KEEP_CUSTOM_TYPES = new Set(["file", "goal-review", "goal-wizard"]);

export interface QuietScheduledPrompt {
	name: string;
	prompt: string;
}

export function parseQuietScheduledPrompt(m: UiMessage): QuietScheduledPrompt | null {
	if (m.role !== "user" || m.customType) return null;
	const text = textOf(m);
	if (!text) return null;
	const match = /^\[定时任务\s+([\s\S]*?)\]\s*([\s\S]*)$/.exec(text);
	if (!match) return null;
	const name = match[1]!.trim();
	if (!name) return null;
	return { name, prompt: match[2] ?? "" };
}

export function isQuietPluginMessage(m: UiMessage): boolean {
	if (m.role !== "custom") return false;
	if (m.customType === BG_TASK_NOTIFICATION_TYPE) return false;
	if (m.customType === "background-job-done") {
		const details = m.details as { ok?: unknown } | undefined;
		return details?.ok !== false;
	}
	return !QUIET_KEEP_CUSTOM_TYPES.has(m.customType ?? "");
}

export function isQuietBgTaskNotice(m: UiMessage): boolean {
	if (m.role !== "custom" || m.customType !== BG_TASK_NOTIFICATION_TYPE) return false;
	const entries = bgTaskEntriesFromMessage(m);
	if (entries.length === 0) return false;
	return entries.every((entry) => entry.status === "completed" || entry.status === "running");
}

function isFoldableNonAssistant(m: UiMessage): boolean {
	return isQuietCollabNotice(m) || isQuietPluginMessage(m) || isQuietBgTaskNotice(m);
}

function isFinalTextAssistant(m: UiMessage): boolean {
	if (!isAssistantLike(m) || !hasQuietText(m)) return false;
	if (!Array.isArray(m.content)) return false;
	return !m.content.some((b) => asToolCall(b) || asBash(b));
}

function isAssistantLike(m: UiMessage): boolean {
	return m.role === "assistant" || !m.role;
}

function isTurnBoundary(m: UiMessage): boolean {
	if (m.customType) return false;
	if (m.role !== "user") return false;
	if (isInlineToolContinueMessage(m)) return false;
	return !collabOf(m);
}

function hasInlineToolCard(m: UiMessage, toolResults?: ReadonlyMap<string, UiMessage>): boolean {
	if (!Array.isArray(m.content)) return false;
	for (const b of m.content) {
		const tc = asToolCall(b);
		if (!tc) continue;
		if (tc.name === PRESENT_FILES_TOOL_NAME) {
			if (
				resolvePresentArgs({
					argumentsText: tc.argumentsText,
					result: toolResults?.get(tc.id),
				})
			) {
				return true;
			}
		}
		if (tc.name === AGENT_BOT_TOOL_NAME) {
			if (
				resolveAgentBotDraftDetail({
					argumentsText: tc.argumentsText,
					result: toolResults?.get(tc.id),
				})
			) {
				return true;
			}
		}
	}
	return false;
}

function turnKeepSet(messages: readonly UiMessage[], opts: QuietFoldOptions): Set<UiMessage> {
	const keep = new Set<UiMessage>();
	let finalIdx = -1;
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i];
		if (isAssistantLike(m) && hasQuietText(m)) {
			finalIdx = i;
			break;
		}
	}

	for (let i = finalIdx; i >= 0; i--) {
		const m = messages[i]!;
		if (isAssistantLike(m)) {
			if (isFinalTextAssistant(m)) {
				keep.add(m);
				continue;
			}
			break;
		}
		if (!isFoldableNonAssistant(m)) break;
	}
	for (let i = 0; i < messages.length; i++) {
		const m = messages[i];
		if (isFoldableNonAssistant(m)) continue;
		if (!isAssistantLike(m)) {

			keep.add(m);
			continue;
		}
		if (i === finalIdx) keep.add(m);
		if (m.errorMessage) keep.add(m);
		if (opts.streamingId && m.id === opts.streamingId) keep.add(m);
		if (opts.keepIds?.has(m.id)) keep.add(m);
		if (hasInlineToolCard(m, opts.toolResults)) keep.add(m);
	}
	return keep;
}

function appendTurnQuiet(out: QuietItem[], items: readonly MessageClusterItem[], opts: QuietFoldOptions): void {
	const all: UiMessage[] = [];
	for (const it of items) {
		if (it.type === "single") all.push(it.message);
		else all.push(...it.messages);
	}
	if (all.length === 0) return;
	const keep = turnKeepSet(all, opts);
	let insertAt = out.length;
	let sawBoundary = false;

	let pending: UiMessage[] = [];

	let foldIdx = -1;
	const flushPending = () => {
		if (pending.length === 0) return;
		out.push({ type: "quiet_fold", id: `quiet-${pending[0].id}`, messages: pending });
		foldIdx = out.length - 1;
		pending = [];
	};

	for (const it of items) {
		if (it.type === "single") {
			if (keep.has(it.message)) {
				flushPending();
				out.push(it);
				if (!sawBoundary && isTurnBoundary(it.message)) {
					insertAt = out.length;
					sawBoundary = true;
				}
			} else {
				pending.push(it.message);
			}
			continue;
		}
		const keptMsgs = it.messages.filter((m) => keep.has(m));
		pending.push(...it.messages.filter((m) => !keep.has(m)));
		if (keptMsgs.length === 0) continue;
		flushPending();
		out.push(
			keptMsgs.length === it.messages.length
				? it
				: { type: "tool_cluster", id: `quiet-cluster-${keptMsgs[0].id}`, messages: keptMsgs },
		);
	}

	if (pending.length > 0) {
		const existing = foldIdx >= 0 ? out[foldIdx] : null;
		if (existing && existing.type === "quiet_fold") {
			existing.messages.push(...pending);
		} else {
			out.splice(insertAt, 0, { type: "quiet_fold", id: `quiet-${pending[0].id}`, messages: pending });
		}
		pending = [];
	}
}

export function foldQuietItems(items: readonly MessageClusterItem[], opts: QuietFoldOptions = {}): QuietItem[] {
	const out: QuietItem[] = [];
	let turn: MessageClusterItem[] = [];

	for (const it of items) {
		if (it.type === "single" && turn.length > 0 && isTurnBoundary(it.message)) {
			appendTurnQuiet(out, turn, opts);
			turn = [];
		}
		turn.push(it);
	}
	appendTurnQuiet(out, turn, opts);
	return out;
}

export function summarizeQuietFold(messages: readonly UiMessage[]): QuietFoldSummary {
	const summary: QuietFoldSummary = { total: messages.length, thinking: 0, tools: 0, bash: 0, collab: 0, other: 0 };
	for (const m of messages) {
		if (isQuietCollabNotice(m)) {
			summary.collab++;
			continue;
		}
		let counted = false;
		for (const b of m.content ?? []) {
			if (asThinking(b)) {
				summary.thinking++;
				counted = true;
			} else if (asToolCall(b)) {
				summary.tools++;
				counted = true;
			} else if (asBash(b)) {
				summary.bash++;
				counted = true;
			}
		}
		if (!counted) summary.other++;
	}
	return summary;
}

export function summarizeQuietActions(messages: readonly UiMessage[]): string[] {
	const seen = new Set<string>();
	const actions: string[] = [];
	for (const m of messages) {
		for (const b of m.content ?? []) {
			const tc = asToolCall(b);
			if (tc?.name && !seen.has(tc.name)) {
				seen.add(tc.name);
				actions.push(tc.name);
				continue;
			}
			if (asBash(b) && !seen.has("bash")) {
				seen.add("bash");
				actions.push("bash");
			}
		}
	}
	return actions;
}

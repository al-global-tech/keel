import type { TurnAgentMessage, TurnEntry } from "../../contracts/turns.js";

export function isPromptAsideEntry(entry: TurnEntry): boolean {
	const customType =
		entry.customType ??
		(entry.type === "message" && entry.message?.role === "custom" ? entry.message.customType : undefined);
	return (
		(entry.type === "custom_message" || (entry.type === "message" && entry.message?.role === "custom")) &&
		(customType === "file" || customType === "parallel-work-reminder")
	);
}

export function isUserMessageEntry(entry: TurnEntry): boolean {
	return entry.type === "message" && entry.message?.role === "user";
}

export function isConversationTurnEntry(entry: TurnEntry): boolean {
	if (entry.type === "compaction" || entry.type === "branch_summary") return true;
	if (entry.type !== "message" || !entry.message) return false;
	const role = entry.message.role;
	return (
		role === "assistant" ||
		role === "toolResult" ||
		role === "bashExecution" ||
		role === "branchSummary" ||
		role === "compactionSummary" ||
		role === "user"
	);
}

export function undeletedContextEntries(entries: readonly TurnEntry[]): TurnEntry[] {
	const edits = new Map<string, unknown>();
	for (const entry of entries) {
		if (entry.type === "context_edit" && typeof entry.targetId === "string")
			edits.set(entry.targetId, entry.replacement);
	}
	return entries.filter((entry) => edits.get(entry.id) !== null);
}

export function messageDeletionTargets(entries: readonly TurnEntry[], targetId: string): string[] {
	const visible = undeletedContextEntries(entries);
	const index = visible.findIndex((entry) => entry.id === targetId);
	const target = visible[index];
	const role = target?.message?.role ?? "";
	if (!target || target.type !== "message" || (role !== "user" && role !== "assistant")) {
		throw new Error("Message is no longer available for deletion");
	}
	const ids = new Set([target.id]);
	if (role === "user") {
		for (let i = index - 1; i >= 0; i--) {
			const entry = visible[i];
			if (entry.type === "message" && entry.message?.role !== "system" && !isPromptAsideEntry(entry)) break;
			if (entry.type === "compaction" || entry.type === "branch_summary") break;
			if (isPromptAsideEntry(entry)) ids.add(entry.id);
		}
	} else {
		const calls = new Set(toolCallIds(target).map((call) => call.id));
		for (const entry of visible.slice(index + 1)) {
			if (entry.type !== "message" || entry.message?.role !== "toolResult") continue;
			const toolCallId = entry.message.toolCallId;
			if (toolCallId && calls.has(toolCallId)) ids.add(entry.id);
		}
	}
	return [...ids];
}

export function resolveEntry(
	entries: readonly TurnEntry[],
	uiIds: ReadonlyMap<string, string>,
	messageId: string,
): TurnEntry | undefined {
	const direct = entries.find((entry) => entry.id === messageId);
	if (direct) return direct;
	for (const entry of entries) if (uiIds.get(entry.id) === messageId) return entry;
	return undefined;
}

export interface ToolCallRef {
	id: string;
	name: string;
}

export function toolCallIds(entry: TurnEntry): ToolCallRef[] {
	const content = entry.message?.content;
	if (!Array.isArray(content)) return [];
	const out: ToolCallRef[] = [];
	for (const block of content) {
		const b = block as { type?: unknown; id?: unknown; name?: unknown };
		if (b.type !== "toolCall" || typeof b.id !== "string") continue;
		out.push({ id: b.id, name: typeof b.name === "string" ? b.name : "" });
	}
	return out;
}

export function findTurnBaseEntryId(entryOf: (id: string) => TurnEntry | undefined, entryId: string): string | null {
	const target = entryOf(entryId);
	if (!target) return null;
	if (!isUserMessageEntry(target)) return target.parentId ?? null;

	let currentId: string | null | undefined = entryId;
	while (currentId) {
		const entry = entryOf(currentId);
		if (!entry) break;
		const parentId = entry.parentId;
		if (!parentId) return null;
		const parentEntry = entryOf(parentId);
		if (!parentEntry) return null;
		if (isConversationTurnEntry(parentEntry)) return parentId;
		currentId = parentId;
	}
	return null;
}

export function discardedScheduleCalls(branchEntries: readonly TurnEntry[], baseEntryId: string | null): Set<string> {
	const baseIndex = baseEntryId ? branchEntries.findIndex((entry) => entry.id === baseEntryId) : -1;
	if (baseEntryId && baseIndex < 0) throw new Error("Reask base is no longer on the current branch");
	const calls = new Set<string>();
	for (const entry of branchEntries.slice(baseIndex + 1)) {
		if (entry.type !== "message" || entry.message?.role !== "assistant") continue;
		for (const call of toolCallIds(entry)) if (call.name === "schedule") calls.add(call.id);
	}
	return calls;
}

const ASSISTANT_ERROR_FALLBACK = "Model call failed";

export function lastAssistantError(messages: readonly TurnAgentMessage[]): string | undefined {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i];
		if (message.role !== "assistant") continue;
		const errorMessage = typeof message.errorMessage === "string" ? message.errorMessage.trim() : "";
		if (errorMessage !== "") return errorMessage;
		if (message.stopReason === "error") return ASSISTANT_ERROR_FALLBACK;
		return undefined;
	}
	return undefined;
}

export function lastAssistantFailed(messages: readonly TurnAgentMessage[]): boolean {
	return lastAssistantError(messages) !== undefined;
}

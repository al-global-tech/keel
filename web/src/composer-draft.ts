export function mergeRecalledDraft(current: string, recalled: string): string {
	if (!recalled) return current;
	if (!current.trim()) return recalled;
	return `${current.replace(/\s+$/, "")}\n${recalled}`;
}

export type DraftAttachmentRef = Omit<DraftAttachment, "path" | "name"> & { path?: string; name?: string };

export interface DraftRecord {
	text: string;
	attachments: DraftAttachmentRef[];
	ts: number;
}

function hasDraftContent(draft: { text?: string; attachments?: DraftAttachmentRef[] } | null | undefined): boolean {
	return Boolean(draft && ((draft.text ?? "").trim() || (draft.attachments?.length ?? 0) > 0));
}

function asDraftRecord(draft: { text?: string; attachments?: DraftAttachmentRef[]; ts: number }): DraftRecord {
	return { text: draft.text ?? "", attachments: draft.attachments ?? [], ts: draft.ts };
}

export function selectDraftToRestore(
	server: { text: string; attachments?: DraftAttachmentRef[]; ts: number } | null | undefined,
	local: { text: string; attachments?: DraftAttachmentRef[]; ts: number } | null,
	appliedTs: number,
): DraftRecord | null {
	let best: DraftRecord | null = null;
	if (server && server.ts > 0 && hasDraftContent(server)) best = asDraftRecord(server);
	if (local && hasDraftContent(local) && local.ts > (best?.ts ?? 0)) best = asDraftRecord(local);
	if (!best || best.ts <= appliedTs) return null;
	return best;
}

export interface DraftAttachment {
	path: string;
	name: string;
	mode?: "inline" | "reference" | "lines" | "page" | "conversation" | "quote" | "canvas" | "terminal";
	quote?: import("../../shared/protocol.js").TextQuote;

	terminalId?: string;
	conversationId?: string;
	sessionPath?: string;
	isDir?: boolean;
	lines?: { start: number; end: number };
	imageData?: string;
	mimeType?: string;
	fileData?: string;

	attachmentHash?: string;
	attachmentUrl?: string;
	size?: number;
	key?: string;
}

export function attachmentIdentity(a: DraftAttachment): string | null {
	if (a.mode === "quote" && a.quote) {
		return `quote:${JSON.stringify([a.quote.sessionId ?? "", a.quote.messageId, a.quote.role, a.quote.text])}`;
	}
	if (a.mode === "terminal" && a.terminalId) return `terminal:${a.terminalId}`;
	if (a.key) return `key:${a.key}`;
	if (a.mode === "conversation") {
		if (a.conversationId) return `conv:id:${a.conversationId}`;
		if (a.sessionPath) return `conv:path:${a.sessionPath}`;
		return null;
	}
	if (!a.path) return null;
	return `${a.path}|${a.mode}|${a.lines ? `${a.lines.start}-${a.lines.end}` : ""}`;
}

export function draftAttachmentRef(input: DraftAttachmentRef): DraftAttachment | null {
	const a = { ...input, path: input.path ?? "", name: input.name ?? input.path ?? "" };
	if (a.mode === "quote" && a.quote) return { path: "", name: "", mode: "quote", quote: a.quote, key: a.key };
	if (a.mode === "terminal" && a.terminalId)
		return { path: a.path, name: a.name, mode: "terminal", terminalId: a.terminalId, key: a.key };
	if (a.attachmentHash) {
		return {
			path: a.path,
			name: a.name,
			mode: a.mode,
			attachmentHash: a.attachmentHash,
			...(a.attachmentUrl ? { attachmentUrl: a.attachmentUrl } : {}),
			...(a.mimeType ? { mimeType: a.mimeType } : {}),
			...(typeof a.size === "number" ? { size: a.size } : {}),
			key: a.key,
		};
	}
	if (a.mode === "conversation" && (a.conversationId || a.sessionPath)) {
		return {
			path: a.path,
			name: a.name,
			mode: "conversation",
			...(a.conversationId ? { conversationId: a.conversationId } : {}),
			...(a.sessionPath ? { sessionPath: a.sessionPath } : {}),
			key: a.key,
		};
	}
	if (!a.path) return null;
	return {
		path: a.path,
		name: a.name,
		mode: a.mode,
		isDir: a.isDir,
		...(a.lines ? { lines: a.lines } : {}),
		key: a.key,
	};
}

export function toDraftAttachments(items: DraftAttachmentRef[] | undefined): DraftAttachment[] {
	if (!items?.length) return [];
	const out: DraftAttachment[] = [];
	for (const item of items) {
		const ref = draftAttachmentRef(item);
		if (ref) out.push(ref);
	}
	return out;
}

export function fromDraftAttachments(items: DraftAttachmentRef[] | undefined): DraftAttachment[] {
	return (items ?? []).map((item) => ({
		...item,
		path: item.path ?? "",
		name: item.name ?? item.path ?? "",
	}));
}

export function appendDraftAttachments(current: DraftAttachment[], incoming: DraftAttachment[]): DraftAttachment[] {
	if (incoming.length === 0) return current;
	if (current.length === 0) return [...incoming];
	const seen = new Set(current.map(attachmentIdentity).filter((id): id is string => id !== null));
	const out = [...current];
	for (const item of incoming) {
		const id = attachmentIdentity(item);
		if (id !== null) {
			if (seen.has(id)) continue;
			seen.add(id);
		}
		out.push(item);
	}
	return out;
}

export function shouldCarryOverDraft(
	pendingCarry: string | null | undefined,
	targetMessageCount: number,
	hasExistingDraftOnTarget: boolean,
): boolean {
	if (!pendingCarry || !pendingCarry.trim()) return false;
	if (targetMessageCount > 0) return false;
	if (hasExistingDraftOnTarget) return false;
	return true;
}

export function shouldAdoptFirstIdentity(input: {
	previousScope: string | null;
	nextScope: string | null;
	touched: boolean;
}): boolean {
	return input.previousScope === null && input.nextScope !== null && input.touched;
}

export function shouldPreserveDraftOnSwitch(
	pendingCarry: { text?: string; attachments?: DraftAttachmentRef[] } | string | null | undefined,
	_userEditedAfterSwitch: boolean,
	_targetMessageCount: number,
	_hasExistingDraftOnTarget: boolean,
	preserveDraftAcrossConversations: boolean = false,
): boolean {

	const carry = typeof pendingCarry === "string" ? { text: pendingCarry } : (pendingCarry ?? null);
	if (!hasDraftContent(carry)) return false;
	return Boolean(preserveDraftAcrossConversations);
}

export type TemplateFillChoice = "cancel" | "append" | "overwrite";

export function shouldConfirmTemplateFill(current: string, incoming: string): boolean {
	if (!incoming || !incoming.trim()) return false;
	const cur = current.trim();
	if (!cur) return false;
	if (cur === incoming.trim()) return false;
	return true;
}

export function applyTemplateFill(current: string, incoming: string, choice: TemplateFillChoice): string | null {
	switch (choice) {
		case "cancel":
			return null;
		case "append":
			return mergeRecalledDraft(current, incoming);
		case "overwrite":
			return incoming;
	}
}

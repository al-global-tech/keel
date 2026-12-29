import type { AgentSession, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { MessageEditSession, TurnAgentMessage, TurnCustomMessage, TurnEntry } from "../../contracts/turns.js";
import { uiMessageId, type AgentMessage } from "../../serialize.js";

export type EditSessionHost = Pick<
	AgentSession,
	| "isStreaming"
	| "sessionFile"
	| "sessionManager"
	| "abort"
	| "clearQueue"
	| "reload"
	| "refreshContext"
	| "sendCustomMessage"
> &
	Partial<
		Pick<
			AgentSession,
			"messages" | "model" | "isRetrying" | "waitForIdle" | "thinkingLevel" | "setThinkingLevel" | "navigateTree"
		>
	>;

function toTurnEntry(entry: SessionEntry): TurnEntry {
	const raw = entry as {
		targetId?: string;
		replacement?: unknown;
		summary?: unknown;
		content?: unknown;
		label?: unknown;
		timestamp?: unknown;
	};
	const timestamp = typeof raw.timestamp === "string" ? Date.parse(raw.timestamp) : Number.NaN;
	return {
		id: entry.id,
		type: entry.type,
		parentId: entry.parentId,
		...(entry.type === "message" ? { message: entry.message } : {}),
		...("customType" in entry && typeof entry.customType === "string" ? { customType: entry.customType } : {}),
		...("display" in entry && typeof entry.display === "boolean" ? { display: entry.display } : {}),
		...(typeof raw.targetId === "string" ? { targetId: raw.targetId } : {}),
		...("replacement" in entry ? { replacement: raw.replacement } : {}),
		...(typeof raw.summary === "string" ? { summary: raw.summary } : {}),
		...(raw.content !== undefined ? { content: raw.content } : {}),
		...(typeof raw.label === "string" ? { label: raw.label } : {}),
		...(Number.isFinite(timestamp) ? { timestamp } : {}),
	};
}

export function createSessionEditor(host: EditSessionHost): MessageEditSession {
	const manager = host.sessionManager;
	return {
		get sessionFile(): string | undefined {
			return host.sessionFile;
		},
		get isStreaming(): boolean {
			return host.isStreaming;
		},
		get model(): unknown {
			return host.model;
		},
		get thinkingLevel(): string {
			return host.thinkingLevel ?? "off";
		},
		abort: () => host.abort(),
		clearQueue: () => host.clearQueue(),
		waitForIdle: () => host.waitForIdle?.() ?? Promise.resolve(),
		isRetrying: () => host.isRetrying === true,
		sessionToken: () => host,
		setThinkingLevel: (level) => host.setThinkingLevel?.(level as Parameters<AgentSession["setThinkingLevel"]>[0]),
		agentMessages: (): readonly TurnAgentMessage[] => host.messages ?? [],
		contextEntries: () => manager.buildContextEntries().map(toTurnEntry),

		allEntries: () => manager.getEntries().map(toTurnEntry),
		navigateTree: async (targetId, options) => {
			const navigate = host.navigateTree;
			if (!navigate) throw new Error("Session tree navigation is not available");
			const result = await navigate.call(host, targetId, {
				...(options?.summarize !== undefined ? { summarize: options.summarize } : {}),
				...(options?.customInstructions !== undefined ? { customInstructions: options.customInstructions } : {}),
				...(options?.label !== undefined ? { label: options.label } : {}),
			});
			return {
				cancelled: result.cancelled,
				...(result.aborted ? { aborted: true } : {}),
				...(typeof result.editorText === "string" ? { editorText: result.editorText } : {}),
			};
		},
		branchEntries: () => manager.getBranch().map(toTurnEntry),
		entry: (id) => {
			const entry = manager.getEntry(id);
			return entry ? toTurnEntry(entry) : undefined;
		},
		leafId: () => manager.getLeafId(),

		uiIds: () => {
			const ids = new Map<string, string>();
			let index = 0;
			for (const projected of manager.buildSessionProjection().entries) {
				for (const message of projected.messages) {
					ids.set(projected.sourceEntry.id, uiMessageId(message as AgentMessage, index));
					index += 1;
				}
			}
			return ids;
		},
		hideEntry: (targetId) => void manager.appendContextEdit(targetId, null),
		branch: (fromId) => manager.branch(fromId),
		resetLeaf: () => manager.resetLeaf(),
		appendCustomEntry: (customType, data) => void manager.appendCustomEntry(customType, data),
		rebuildMessages: () => host.refreshContext(),
		reload: () => host.reload(),

		restoreSessionFile: (sessionFile) => {
			if (sessionFile) manager.setSessionFile(sessionFile);
		},
		sendCustomMessage: (message: TurnCustomMessage, options) =>
			host.sendCustomMessage(
				{
					customType: message.customType,
					content: message.content as Parameters<EditSessionHost["sendCustomMessage"]>[0]["content"],
					display: message.display,
					details: message.details,
				},

				options,
			),
	};
}

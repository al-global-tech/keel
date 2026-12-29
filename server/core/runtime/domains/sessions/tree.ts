import type { ConversationId } from "../../contracts/ids.js";
import type { MessageEditSession } from "../../contracts/turns.js";
import type { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";
import type { ServerMessage, SessionTreeFilter, SessionTreeView } from "../../../../../shared/protocol.js";
import { restoreLeaf } from "./leaf.js";
import { buildSessionTree, effectiveLeafId, entryChain } from "./session-tree-model.js";

export interface SessionTreeOptions {
	registry: ConversationRegistry<Conversation>;

	editorOf?(conversationId: ConversationId): MessageEditSession | undefined;
	notice(level: "info" | "warning" | "error", text: string, textEn: string): void;
	emit(msg: ServerMessage): void;

	sessionsChanged?(conversationId: ConversationId): void;
	flushSnapshot(): void;
}

export interface SessionTreeNavigateInput {
	entryId: string;
	conversationId?: string;
	summarize?: boolean;

	customInstructions?: string;
	label?: string;
	filter?: SessionTreeFilter;
}

export interface SessionTreeHandlers {

	getSessionTree(conversationId?: string, filter?: SessionTreeFilter): void;

	navigateSessionTree(input: SessionTreeNavigateInput): Promise<void>;
}

function normalizeFilter(value: unknown): SessionTreeFilter {
	return value === "all" || value === "user" ? value : "default";
}

function viewOf(
	conversationId: string,
	editor: MessageEditSession | undefined,
	filter: SessionTreeFilter,
): SessionTreeView {
	const entries = editor?.allEntries?.();
	if (!editor || !entries) {
		return {
			conversationId,
			leafId: null,
			supported: false,
			canSummarize: false,
			total: 0,
			depth: 0,
			filter,
			roots: [],
		};
	}

	const leafId = effectiveLeafId(entries, editor.leafId());
	const byId = new Map(entries.map((entry) => [entry.id, entry]));
	return {
		conversationId,
		leafId,
		supported: true,

		canSummarize: typeof editor.navigateTree === "function" && editor.model != null,
		total: entries.filter((entry) => entry.type !== "label").length,
		depth: entryChain(byId, leafId).filter((id) => byId.get(id)?.type !== "label").length,
		filter,
		roots: buildSessionTree({ entries, leafId, filter }),
	};
}

export function createSessionTreeHandlers(options: SessionTreeOptions): SessionTreeHandlers {
	const resolve = (conversationId?: string) => {
		const conv = conversationId ? options.registry.get(conversationId) : options.registry.activeConv();
		return conv ? { conv, editor: options.editorOf?.(conv.id) } : undefined;
	};

	return {
		getSessionTree(conversationId, filter) {
			const wanted = normalizeFilter(filter);
			const target = resolve(conversationId);
			const id = target?.conv.id ?? conversationId ?? options.registry.activeId() ?? "";
			options.emit({ type: "session_tree", view: viewOf(id, target?.editor, wanted) });
		},

		async navigateSessionTree(input) {
			const filter = normalizeFilter(input.filter);
			const target = resolve(input.conversationId);
			const conversationId = target?.conv.id ?? input.conversationId ?? options.registry.activeId() ?? "";
			const editor = target?.editor;
			if (!target || !editor || typeof editor.navigateTree !== "function") {
				options.notice("error", "当前引擎不支持会话树", "This engine does not support the session tree");
				options.emit({ type: "session_tree", view: viewOf(conversationId, editor, filter), result: { ok: false } });
				return;
			}
			const previousLeaf = editor.leafId();
			const token = editor.sessionToken();

			const stillCurrent = (): boolean =>
				options.registry.get(target.conv.id) === target.conv &&
				options.editorOf?.(target.conv.id)?.sessionToken() === token;
			const reply = (result: { ok: boolean; editorText?: string }): void =>
				options.emit({ type: "session_tree", view: viewOf(conversationId, editor, filter), result });
			try {
				const instructions = input.customInstructions?.trim();
				const outcome = await editor.navigateTree(input.entryId, {
					...(input.summarize !== undefined ? { summarize: input.summarize } : {}),
					...(instructions ? { customInstructions: instructions } : {}),
					...(input.label !== undefined ? { label: input.label } : {}),
				});
				if (!stillCurrent()) {
					reply({ ok: false });
					return;
				}
				if (outcome.cancelled || outcome.aborted) {
					options.notice("info", "已取消跳转", "Navigation cancelled");
					reply({ ok: false });
					return;
				}

				options.flushSnapshot();
				options.sessionsChanged?.(target.conv.id);
				reply({ ok: true, ...(outcome.editorText !== undefined ? { editorText: outcome.editorText } : {}) });
			} catch (error) {
				if (stillCurrent()) restoreLeaf(editor, previousLeaf);
				options.notice(
					"error",
					`跳转失败：${(error as Error).message}`,
					`Navigation failed: ${(error as Error).message}`,
				);
				reply({ ok: false });
			}
		},
	};
}

export type SessionTreeFilter = "default" | "all" | "user";

export type SessionTreeEntryKind = "message" | "compaction" | "branch_summary" | "custom" | "other";

export interface SessionTreeEntry {
	id: string;
	kind: SessionTreeEntryKind;

	role?: string;

	preview: string;

	tools?: string[];

	timestamp?: number;
	label?: string;

	active: boolean;

	hidden: number;

	abandons: number;

	fillsEditor: boolean;
	children: SessionTreeEntry[];
}

export interface SessionTreeView {
	conversationId: string;
	leafId: string | null;

	supported: boolean;

	canSummarize: boolean;

	total: number;

	depth: number;
	filter: SessionTreeFilter;
	roots: SessionTreeEntry[];
}

export interface SessionTreeNavigateResult {
	ok: boolean;

	editorText?: string;
}

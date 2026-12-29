import type { UiMessage } from "./protocol.js";

export const IMPORT_ENGINES = ["claude", "codex", "agy", "opencode", "dsh", "pi"] as const;

export type ImportEngineId = (typeof IMPORT_ENGINES)[number];

export function isImportEngineId(value: unknown): value is ImportEngineId {
	return typeof value === "string" && (IMPORT_ENGINES as readonly string[]).includes(value);
}

export interface ImportSessionMeta {
	engine: ImportEngineId;
	externalId: string;
	title: string;
	cwd: string;
	createdAt: number;
	updatedAt: number;

	messageCount?: number;
	preview: string;
	sourcePath: string;
	model?: string;
}

export interface ImportSource {
	readonly engine: ImportEngineId;

	available(): boolean;

	list(limit: number): Promise<ImportSessionMeta[]>;

	read(meta: ImportSessionMeta): Promise<UiMessage[]>;
}

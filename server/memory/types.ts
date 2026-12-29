export type MemoryCallerKind = "server" | "plugin" | "bot" | "agent" | "ui";

export interface MemoryCaller {
	kind: MemoryCallerKind;
	id: string;

	allowedScopes?: readonly string[];
}

export type MemoryWriteMode = "overwrite" | "append" | "section";

export interface MemoryWriteInput {

	scope: string;

	path: string;
	content: string;

	mode?: MemoryWriteMode;

	section?: string;
}

export interface MemoryWriteResult {
	ok: true;
	scope: string;
	path: string;
	bytes: number;
	totalLines: number;
	vectorStatus: "synced" | "fts_only";
	chunksIndexed: number;
	chunksReused: number;
	chunksEmbedded: number;
}

export interface MemoryReadInput {
	scope: string;
	path: string;

	startLine?: number;

	endLine?: number;
}

export interface MemoryReadResult {
	scope: string;
	path: string;
	content: string;
	totalLines: number;
	startLine: number;
	endLine: number;
	frontmatter: Record<string, unknown>;
	mtimeMs: number;
}

export type MemorySearchMode = "hybrid" | "vector" | "fts";

export interface MemorySearchInput {

	scopes: string | readonly string[];
	query: string;
	topK?: number;
	mode?: MemorySearchMode;
	minScore?: number;
}

export interface MemorySearchHit {
	scope: string;
	path: string;
	heading: string;
	startLine: number;
	endLine: number;
	snippet: string;
	score: number;
	vectorScore?: number;
	ftsScore?: number;
}

export interface MemorySearchResult {
	query: string;
	modeUsed: MemorySearchMode;
	hits: MemorySearchHit[];
	totalChunks: number;
}

export interface MemoryDocMeta {
	scope: string;
	path: string;
	name: string;
	title?: string;
	tags: string[];
	mtimeMs: number;
	sizeBytes: number;
	vectorSynced: boolean;
}

export interface MemoryTreeFolder {
	name: string;
	path: string;
	folders: MemoryTreeFolder[];
	docs: MemoryDocMeta[];
}

export interface MemoryTreeResult {
	scope: string;
	folders: MemoryTreeFolder[];
	docs: MemoryDocMeta[];

	aliases: Record<string, string>;
}

export interface MemoryChunk {
	heading: string;
	startLine: number;
	endLine: number;
	text: string;
	chunkHash: string;
}

export interface ParsedMarkdownDoc {
	frontmatter: Record<string, unknown>;
	title?: string;
	tags: string[];
	body: string;
	chunks: MemoryChunk[];
}

export interface EmbeddingProvider {
	readonly id: string;
	readonly model: string;
	embed(texts: readonly string[]): Promise<Float32Array[]>;
}

export interface MemoryIndexStats {
	docs: number;
	chunks: number;
	embeddedChunks: number;
	embedder: { id: string; model: string } | null;
}

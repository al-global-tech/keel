import type {
	Block,
	ConversationRecord,
	ConversationSummary,
	EngineCapability,
	EngineId,
	MessageRecord,
	SinkPlan,
	Refusal,
	SinkReceipt,
	SourceSessionMeta,
	VerifyOutcome,
} from "./types.js";

export interface FileStat {
	size: number;
	mtimeMs: number;
}

export interface FilePort {
	stat(path: string): Promise<FileStat | null>;
	readLines(path: string): AsyncIterable<string>;

	readFile(path: string): Promise<string>;
	writeFile(path: string, data: string): Promise<void>;
	uniqTmp(path: string): Promise<string>;
	rename(from: string, to: string): Promise<void>;
	rm(path: string): Promise<void>;
	mkdirp(path: string): Promise<void>;
	listDir(path: string): Promise<{ name: string; isDir: boolean }[]>;
}

export interface ConversationStore {
	load(id: string): Promise<ConversationRecord | null>;
	save(record: ConversationRecord): Promise<void>;
	list(query?: { scope?: string; limit?: number }): Promise<ConversationSummary[]>;
	delete(id: string): Promise<void>;
}

export interface TranscriptLocator {
	rootFor(engine: EngineId): string | null;
}

export interface ReadContext {

	root: string | null;

	files: FilePort;

	signal?: AbortSignal;
}

export interface ConversationSource {

	list(limit: number, ctx: ReadContext): Promise<SourceSessionMeta[]>;
	read(meta: SourceSessionMeta, ctx: ReadContext): AsyncIterable<MessageRecord>;
}

export interface PlanContext {

	root: string | null;

	existingSessionId?: string;
}

export interface SinkContext extends PlanContext {

	tmpPath: string;
	files: FilePort;
}

export interface VerifyContext {
	root: string | null;
	files: FilePort;

	path: string;
}

export interface ConversationSink {
	capabilities: Omit<EngineCapability, "id">;

	plan(record: ConversationRecord, ctx: PlanContext): Promise<SinkPlan | null>;

	write(record: ConversationRecord, plan: SinkPlan, ctx: SinkContext): Promise<SinkReceipt>;

	restore?(
		transcript: BundledTranscript,
		record: ConversationRecord,
		ctx: { root: string | null; files: FilePort; tmpPath: string },
	): Promise<SinkReceipt | null>;

	verify?(receipt: SinkReceipt, record: ConversationRecord, ctx: VerifyContext): Promise<VerifyOutcome>;
}

export interface EngineAdapter {
	id: EngineId;
	source?: ConversationSource;
	sink?: ConversationSink;
}

export interface EngineCatalog {
	list(): EngineAdapter[];
	get(id: EngineId): EngineAdapter | undefined;
	source(id: EngineId): ConversationSource | undefined;
	sink(id: EngineId): ConversationSink | undefined;
	capabilities(): EngineCapability[];
}

export interface BundledTranscript {
	engine: EngineId;
	sessionId: string;
	text: string;
}

export interface BundleManifest {
	formatVersion: number;
	minReaderVersion: number;

	engine: EngineId;
	sessionId?: string;
	title: string;
	scope: string;
	cwd: string;
	createdAt: number;
	updatedAt: number;
	messages: number;

	exportFidelity: "full" | "condensed";
}

export interface BundleContents {
	manifest: BundleManifest;

	record: ConversationRecord;
	transcripts: BundledTranscript[];
}

export interface BundleCodec {

	encode(input: {
		manifest?: Partial<BundleManifest>;
		record: ConversationRecord;
		transcripts?: readonly BundledTranscript[];
		password?: string;
	}): Promise<Uint8Array>;
	decode(bytes: Uint8Array, options?: { password?: string }): Promise<BundleContents>;
}

export interface DigestComposer {

	compose(record: ConversationRecord, options: { target: EngineId; maxChars?: number }): string;
}

export interface ConversationPorts {
	store: ConversationStore;
	locator: TranscriptLocator;
	engines: EngineCatalog;
	files: FilePort;
	digest: DigestComposer;
	bundle: BundleCodec;
}

export interface ConversationHooks {

	beforeWrite?(request: { id: string; target: EngineId }): Promise<Refusal | undefined>;

	composeDigest?(base: string, ctx: { record: ConversationRecord; target: EngineId }): Promise<string>;

	normalizeBlock?(block: Block, engine: EngineId): Block;
}

export interface RuntimeContext {
	ports: ConversationPorts;
	hooks: ConversationHooks;
}

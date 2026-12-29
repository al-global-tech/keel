import { defaultVerify } from "./convert.js";
import { digestId } from "./ids.js";
import type { ConversationHooks, ConversationPorts } from "./ports.js";
import type { BundledTranscript } from "./ports.js";
import type {
	ConversionMode,
	ConversionReason,
	ConversationRecord,
	EngineId,
	MigrationReceipt,
	SinkReceipt,
} from "./types.js";

export interface ArchiveDeps {
	ports: ConversationPorts;
	hooks?: ConversationHooks;
}

export interface ExportOptions {
	password?: string;

	includeTranscript?: boolean;
}

export interface ImportResult {
	id: string;
	engine: EngineId;
	mode: ConversionMode;

	handoffContext?: string;
	receipt?: MigrationReceipt;
	reason?: ConversionReason;

	remappedFrom?: string;
}

function transcriptPathOf(record: ConversationRecord): string | undefined {
	const migrations = record.provenance.migrations ?? [];
	for (let index = migrations.length - 1; index >= 0; index -= 1) {
		const receipt = migrations[index];
		if (receipt.targetPath && receipt.to === record.provenance.engine) return receipt.targetPath;
	}
	return record.provenance.origin?.path;
}

export async function exportConversation(
	deps: ArchiveDeps,
	id: string,
	options: ExportOptions = {},
): Promise<Uint8Array> {
	const record = await deps.ports.store.load(id);
	if (!record) throw new Error(`conversation not found: ${id}`);

	const transcripts: BundledTranscript[] = [];
	const path = transcriptPathOf(record);
	if (options.includeTranscript !== false && path) {
		try {
			const text = await deps.ports.files.readFile(path);

			if (text && record.provenance.driverSessionId) {
				transcripts.push({
					engine: record.provenance.engine,
					sessionId: record.provenance.driverSessionId,
					text,
				});
			}
		} catch {

		}
	}

	return deps.ports.bundle.encode({
		record,
		transcripts,
		...(options.password ? { password: options.password } : {}),
	});
}

export interface ImportOptions {
	password?: string;

	scope?: string;
}

export async function importConversation(
	deps: ArchiveDeps,
	bytes: Uint8Array,
	options: ImportOptions = {},
): Promise<ImportResult> {
	const contents = await deps.ports.bundle.decode(bytes, options.password ? { password: options.password } : {});
	const incoming = contents.record;

	let remappedFrom: string | undefined;
	let id = incoming.id;
	if (await deps.ports.store.load(id)) {
		remappedFrom = incoming.id;
		id = `${incoming.id}-${digestId(incoming.id, String(incoming.updatedAt)).slice(0, 8)}`;
	}

	const engine = contents.manifest.engine;
	const record: ConversationRecord = {
		...incoming,
		id,
		...(options.scope ? { scope: options.scope } : {}),
		provenance: {
			...incoming.provenance,
			engine,
			driverSessionId: undefined,
			origin: {
				engine,
				sessionId: contents.manifest.sessionId ?? "",
				importedAt: Date.now(),
				fingerprint: digestId(id, String(incoming.updatedAt)),
			},
			migrations: incoming.provenance.migrations ?? [],
		},
	};

	await deps.ports.store.save(record);

	const transcript = contents.transcripts.find((item) => item.engine === engine);
	if (!transcript) {
		const context = deps.ports.digest.compose(record, { target: engine });
		return {
			id,
			engine,
			mode: "handoff",
			handoffContext: context,
			reason: "no-bundled-transcript",
			...(remappedFrom ? { remappedFrom } : {}),
		};
	}

	const sink = deps.ports.engines.sink(engine);
	const root = deps.ports.locator.rootFor(engine);
	if (!sink?.restore) {
		const context = deps.ports.digest.compose(record, { target: engine });
		return {
			id,
			engine,
			mode: "handoff",
			handoffContext: context,
			reason: "no-sink",
			...(remappedFrom ? { remappedFrom } : {}),
		};
	}
	if (!root) {
		const context = deps.ports.digest.compose(record, { target: engine });
		return {
			id,
			engine,
			mode: "handoff",
			handoffContext: context,
			reason: "engine-unavailable",
			...(remappedFrom ? { remappedFrom } : {}),
		};
	}

	const tmp = await deps.ports.files.uniqTmp(`${root}/${engine}-${id}.jsonl`);
	const receipt = await sink.restore(transcript, record, { root, files: deps.ports.files, tmpPath: tmp });
	if (!receipt) {
		await deps.ports.files.rm(tmp);
		const context = deps.ports.digest.compose(record, { target: engine });
		return {
			id,
			engine,
			mode: "handoff",
			handoffContext: context,
			reason: "no-bundled-transcript",
			...(remappedFrom ? { remappedFrom } : {}),
		};
	}

	const verify = await defaultVerify(sink, receipt, record, { ports: deps.ports, hooks: deps.hooks ?? {} }, root, tmp);
	if (!verify.ok) {
		await deps.ports.files.rm(tmp);
		const context = deps.ports.digest.compose(record, { target: engine });
		return {
			id,
			engine,
			mode: "handoff",
			handoffContext: context,
			reason: "verify-failed",
			...(remappedFrom ? { remappedFrom } : {}),
		};
	}

	await deps.ports.files.rename(tmp, receipt.targetPath);
	const migration = receiptToMigration(receipt, engine, "restore", incoming.provenance.engine);
	const next: ConversationRecord = {
		...record,
		updatedAt: Date.now(),
		provenance: {
			...record.provenance,
			engine,
			driverSessionId: receipt.targetSessionId,
			migrations: [...(record.provenance.migrations ?? []), migration],
		},
	};
	await deps.ports.store.save(next);
	return { id, engine, mode: "restore", receipt: migration, ...(remappedFrom ? { remappedFrom } : {}) };
}

function receiptToMigration(
	receipt: SinkReceipt,
	engine: EngineId,
	mode: ConversionMode,
	from: EngineId,
): MigrationReceipt {
	return {
		id: `mig-${engine}-${Date.now()}`,
		at: Date.now(),
		from,
		to: engine,
		mode,
		targetSessionId: receipt.targetSessionId,
		targetPath: receipt.targetPath,
		coverage: "complete",
		dropped: receipt.dropped,
		messages: receipt.messages,
		bytes: receipt.bytes,
	};
}

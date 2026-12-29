import { prepareForTarget } from "./normalize.js";
import { handoffSeedMessage } from "./digest.js";
import { withUnitOfWork } from "./unit-of-work.js";
import type { ConversationHooks, ConversationPorts, ConversationSink } from "./ports.js";
import type {
	Block,
	ConversionReason,
	ConvertPreview,
	ConvertResult,
	ConversationRecord,
	EngineId,
	MessageRecord,
	MigrationReceipt,
	SourceSessionMeta,
	VerifyOutcome,
} from "./types.js";
import { emptyDropped } from "./types.js";

export interface ConvertDeps {
	ports: ConversationPorts;
	hooks: ConversationHooks;

	emit?(event: "migrated", payload: { id: string; engine: EngineId }): void;
}

export class ConversationNotFoundError extends Error {
	constructor(id: string) {
		super(`conversation not found: ${id}`);
		this.name = "ConversationNotFoundError";
	}
}

function lastReceiptTo(record: ConversationRecord, target: EngineId): MigrationReceipt | undefined {
	const migrations = record.provenance.migrations ?? [];
	for (let index = migrations.length - 1; index >= 0; index -= 1) {
		const receipt = migrations[index];
		if (receipt.to === target && receipt.targetSessionId) return receipt;
	}
	return undefined;
}

async function loadRecord(deps: ConvertDeps, id: string): Promise<ConversationRecord> {
	const record = await deps.ports.store.load(id);
	if (!record) throw new ConversationNotFoundError(id);
	return record;
}

function blockSignature(block: Block): string {
	if (block.type === "text") return `text:${String((block as { text?: unknown }).text ?? "")}`;
	if (block.type === "thinking") return `thinking:${String((block as { thinking?: unknown }).thinking ?? "")}`;
	if (block.type === "toolCall") {
		const call = block as { id?: string; name?: string; argumentsText?: string };
		return `call:${call.name ?? ""}:${call.argumentsText ?? ""}`;
	}
	if (block.type === "toolResult") return `result:${String((block as { callId?: string }).callId ?? "")}`;
	return `raw:${block.type}`;
}

function contentSequence(messages: readonly MessageRecord[]): string[] {
	const out: string[] = [];
	for (const message of messages) {
		for (const block of message.blocks) out.push(`${message.role}:${blockSignature(block)}`);
	}
	return out;
}

export async function defaultVerify(
	sink: ConversationSink,
	receipt: { targetPath: string; targetSessionId: string; engine: EngineId },
	record: ConversationRecord,
	deps: ConvertDeps,
	root: string | null,
	path: string,
): Promise<VerifyOutcome> {
	const source = deps.ports.engines.source(receipt.engine);
	if (!source) return { ok: false, reason: "verify-failed", detail: "engine has no source to read back with" };
	const expected = prepareForTarget(record.messages, sink.capabilities.blocks).messages;
	if (expected.length === 0) return { ok: false, reason: "verify-failed", detail: "nothing to write" };

	const meta: SourceSessionMeta = {
		engine: receipt.engine,
		externalId: receipt.targetSessionId,
		title: record.title,
		cwd: record.cwd,
		createdAt: record.createdAt,
		updatedAt: record.updatedAt,
		sourcePath: path,
	};
	const readBack: MessageRecord[] = [];
	try {
		for await (const message of source.read(meta, { root, files: deps.ports.files })) readBack.push(message);
	} catch (error) {
		return { ok: false, reason: "verify-failed", detail: error instanceof Error ? error.message : String(error) };
	}
	if (readBack.length === 0) return { ok: false, reason: "verify-failed", detail: "read back nothing" };

	const want = contentSequence(expected);
	const got = contentSequence(readBack);
	const probe = Math.min(8, want.length);
	if (probe === 0) return { ok: false, reason: "verify-failed", detail: "nothing to compare" };
	for (let index = 0; index < probe; index += 1) {
		if (want[index] !== got[index]) {
			return {
				ok: false,
				reason: "verify-failed",
				detail: `content #${index} differs: ${want[index]} ≠ ${got[index] ?? "(missing)"}`,
			};
		}
	}
	return { ok: true };
}

export async function previewConversion(deps: ConvertDeps, id: string, target: EngineId): Promise<ConvertPreview> {
	const record = await loadRecord(deps, id);
	const sink = deps.ports.engines.sink(target);
	const root = deps.ports.locator.rootFor(target);
	const existing = lastReceiptTo(record, target)?.targetSessionId;
	const plan = sink && root ? await sink.plan(record, { root, existingSessionId: existing }) : null;
	if (!plan) {
		return {
			id,
			target,
			mode: "handoff",
			reason: sink ? "engine-unavailable" : "no-sink",
			dropped: emptyDropped(),
			messages: record.messages.length,
			approxBytes: 0,
			warnings: sink ? ["该引擎在这台机器上没有数据根，只能交接"] : ["该目标引擎没有写入实现，只能交接"],
		};
	}
	return {
		id,
		target,
		mode: plan.mode,
		targetPath: plan.targetPath,
		targetSessionId: plan.targetSessionId,
		dropped: plan.dropped,
		messages: plan.messages,
		approxBytes: plan.approxBytes,
		warnings: plan.warnings,
	};
}

export async function convertConversation(deps: ConvertDeps, id: string, target: EngineId): Promise<ConvertResult> {
	const refusal = await deps.hooks.beforeWrite?.({ id, target });
	if (refusal) return { id, target, outcome: "refused", reason: refusal.reason };

	const record = await loadRecord(deps, id);
	if (record.provenance.engine === target && !record.provenance.driverSessionId) {

		return { id, target, outcome: "converted", reason: "already-target" };
	}

	const root = deps.ports.locator.rootFor(target);
	const sink = deps.ports.engines.sink(target);
	if (!sink) return commitHandoff(deps, record, target, "no-sink");
	if (!root) return commitHandoff(deps, record, target, "engine-unavailable");

	const existing = lastReceiptTo(record, target)?.targetSessionId;
	const plan = await sink.plan(record, { root, existingSessionId: existing });
	if (!plan) return commitHandoff(deps, record, target, "engine-unavailable");

	return withUnitOfWork(async (unit) => {
		const tmp = await deps.ports.files.uniqTmp(plan.targetPath);
		unit.onCleanup(() => deps.ports.files.rm(tmp));
		const receipt = await sink.write(record, plan, {
			root,
			existingSessionId: existing,
			tmpPath: tmp,
			files: deps.ports.files,
		});

		const outcome = sink.verify
			? await sink.verify(receipt, record, { root, files: deps.ports.files, path: tmp })
			: await defaultVerify(sink, receipt, record, deps, root, tmp);

		if (!outcome.ok) {

			return commitHandoff(deps, record, target, "verify-failed");
		}

		await deps.ports.files.rename(tmp, plan.targetPath);
		unit.commit();
		const migration: MigrationReceipt = {
			id: `mig-${record.id}-${target}-${Date.now()}`,
			at: Date.now(),
			from: record.provenance.engine,
			to: target,
			mode: plan.mode,
			targetSessionId: receipt.targetSessionId,
			targetPath: receipt.targetPath,
			coverage: "complete",
			dropped: receipt.dropped,
			messages: receipt.messages,
			bytes: receipt.bytes,
		};
		const next: ConversationRecord = {
			...record,
			updatedAt: Date.now(),
			provenance: {
				...record.provenance,
				engine: target,
				driverSessionId: receipt.targetSessionId,
				migrations: [...(record.provenance.migrations ?? []), migration],
			},
		};
		await deps.ports.store.save(next);
		deps.emit?.("migrated", { id, engine: target });
		return { id, target, outcome: "converted", mode: plan.mode, receipt: migration };
	});
}

async function commitHandoff(
	deps: ConvertDeps,
	record: ConversationRecord,
	target: EngineId,
	reason: ConversionReason,
): Promise<ConvertResult> {
	const base = deps.ports.digest.compose(record, { target });
	const context = deps.hooks.composeDigest ? await deps.hooks.composeDigest(base, { record, target }) : base;
	const lastAt = record.messages[record.messages.length - 1]?.at ?? record.createdAt;
	const migration: MigrationReceipt = {
		id: `mig-${record.id}-${target}-${Date.now()}`,
		at: Date.now(),
		from: record.provenance.engine,
		to: target,
		mode: "handoff",
		coverage: "condensed",
		dropped: emptyDropped(),
		messages: record.messages.length,
		bytes: Buffer.byteLength(context),
		reason,
	};
	const next: ConversationRecord = {
		...record,
		updatedAt: Date.now(),
		messages: [...record.messages, handoffSeedMessage(context, lastAt + 1)],
		provenance: {
			...record.provenance,
			engine: target,
			driverSessionId: undefined,
			migrations: [...(record.provenance.migrations ?? []), migration],
		},
	};
	await deps.ports.store.save(next);
	deps.emit?.("migrated", { id: record.id, engine: target });
	return {
		id: record.id,
		target,
		outcome: "converted",
		mode: "handoff",
		receipt: migration,
		handoffContext: context,
		reason,
	};
}

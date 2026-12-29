import { existsSync } from "node:fs";
import { join } from "node:path";
import { Transcript, type TranscriptLeaseRegistry, type TranscriptStore } from "../../keel-engine/src/index.js";

export function transcriptPathOf(dataDir: string | undefined, sessionId: string): string | null {
	if (!dataDir) return null;
	return join(dataDir, "keel-sessions", `${sessionId}.jsonl`);
}

export interface TranscriptOptions {
	readonly dataDir: string | undefined;
	readonly cwd: string;
	readonly leases: TranscriptLeaseRegistry;
}

export async function createTranscript(opts: TranscriptOptions & { readonly sessionId: string }): Promise<Transcript> {
	const file = transcriptPathOf(opts.dataDir, opts.sessionId);
	return file
		? Transcript.create(file, {
				sessionId: opts.sessionId,
				cwd: opts.cwd,
				leases: opts.leases,
				owner: opts.sessionId,
			})
		: Transcript.inMemory({ sessionId: opts.sessionId, cwd: opts.cwd });
}

export async function resumeTranscript(opts: TranscriptOptions & { readonly sessionId: string }): Promise<Transcript> {
	const file = transcriptPathOf(opts.dataDir, opts.sessionId);

	return file && existsSync(file)
		? Transcript.open(file, { leases: opts.leases, owner: opts.sessionId })
		: Transcript.inMemory({ sessionId: opts.sessionId, cwd: opts.cwd });
}

export async function forkTranscript(input: {

	readonly source: TranscriptStore;
	readonly borrowed: boolean;
	readonly newSessionId: string;
	readonly dataDir: string | undefined;
	readonly atEntryId?: number;
}): Promise<string> {
	const targetFile = transcriptPathOf(input.dataDir, input.newSessionId);
	const fork = input.source.fork;
	if (!targetFile || !fork) return "";
	try {
		const targetEntry = pickBranchEntry(input.source.getBranchPath(), input.atEntryId);
		if (!targetEntry) return "";
		const forked = await fork.call(input.source, targetEntry.id, targetFile, { sessionId: input.newSessionId });
		const forkedId = forked.sessionId;

		forked.release?.();
		return forkedId;
	} finally {
		if (!input.borrowed) input.source.release?.();
	}
}

export function pickBranchEntry<Entry extends { readonly id: string }>(
	entries: readonly Entry[],
	atEntryId?: number,
): Entry | undefined {
	if (typeof atEntryId === "number" && atEntryId >= 0 && atEntryId < entries.length) return entries[atEntryId];
	return entries[entries.length - 1];
}

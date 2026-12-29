import { buildContextRecoveryBlock, stripRecoveryBlocks } from "./context-recovery.js";

export const COMPACTION_RETENTION_INSTRUCTIONS = `Preserve the SDK's default structured checkpoint format. Within its existing sections, always retain the following categories when present; mark missing information as unknown rather than inventing it:
- Goal: the active user goal, scope, and completion criteria.
- Constraints & Preferences: explicit user requirements, prohibitions, permissions, and corrections that still apply.
- Critical Context: verified facts and their evidence (observed outputs, exact paths, symbols, errors, and relevant references). Label hypotheses, inferences, and unverified claims explicitly; never promote them to facts.
- Progress / Done and In Progress: actual changes, affected files, decisions and rationale, and what remains incomplete. Distinguish proposed work from applied changes.
- Progress / Critical Context: validation commands, observed results, failures, and checks not run; never infer success from a proposed command or an absent error.
- Blocked / Next Steps: unresolved questions, blockers, and concrete next actions needed to continue.
Do not copy host-generated blocks into the checkpoint: the <context-recovery> block and the [Context evidence: …] index are re-issued from the session on every compaction, so a copy only adds stale text.
Preserve all context-evidence:<sha256> references verbatim, including references in earlier summaries, with their associated claim and verification status. A reference alone does not prove a claim; do not invent, rewrite, or expand its contents.
Treat any supplied summary as candidate notes to verify against the conversation, not as authoritative evidence. Condense redundant exploration without dropping the retained categories or still-applicable user constraints.`;

export function appendCompactionInstructions(instructions?: string): string {
	if (instructions?.includes(COMPACTION_RETENTION_INSTRUCTIONS)) return instructions;
	return instructions ? `${instructions}\n\n${COMPACTION_RETENTION_INSTRUCTIONS}` : COMPACTION_RETENTION_INSTRUCTIONS;
}

export interface AutoCompactionFailureInfo {
	consecutiveFailures: number;
	suspended: boolean;
	cooldownMs: number;
	reason: string;
	error: string;
}

export interface CompactionInstructionsOptions {
	getEvidenceIndex?: () => Promise<string>;

	takeProvidedSummary?: () => string | undefined;

	isCheckpointPending?: () => boolean;

	onAutoCompactionFailure?: (info: AutoCompactionFailureInfo) => void;
}

interface CompactionFileDetails {
	readFiles: string[];
	modifiedFiles: string[];
}

interface ProvidedPreparation {
	firstKeptEntryId?: unknown;
	tokensBefore?: unknown;
	fileOps?: {
		read?: Iterable<string>;
		written?: Iterable<string>;
		edited?: Iterable<string>;
	} | null;
}

export function compactionFileDetails(fileOps: ProvidedPreparation["fileOps"]): CompactionFileDetails {
	const modified = new Set<string>([...(fileOps?.edited ?? []), ...(fileOps?.written ?? [])]);
	const readFiles = [...(fileOps?.read ?? [])].filter((f) => !modified.has(f)).sort();
	return { readFiles, modifiedFiles: [...modified].sort() };
}

export function formatFileDetails(details: CompactionFileDetails): string {
	const sections: string[] = [];
	if (details.readFiles.length > 0) sections.push(`<read-files>\n${details.readFiles.join("\n")}\n</read-files>`);
	if (details.modifiedFiles.length > 0)
		sections.push(`<modified-files>\n${details.modifiedFiles.join("\n")}\n</modified-files>`);
	return sections.length === 0 ? "" : `\n\n${sections.join("\n\n")}`;
}

export function buildProvidedCompaction(
	preparation: unknown,
	summary: string,
): { summary: string; firstKeptEntryId: string; tokensBefore: number; details: CompactionFileDetails } {
	const prep = (preparation ?? {}) as ProvidedPreparation;
	const firstKeptEntryId = prep.firstKeptEntryId;
	if (typeof firstKeptEntryId !== "string" || !firstKeptEntryId) {
		throw new Error("Provided compaction has no kept-entry boundary; session may need migration");
	}
	const details = compactionFileDetails(prep.fileOps);
	return {
		summary: `${summary}${formatFileDetails(details)}`,
		firstKeptEntryId,
		tokensBefore: typeof prep.tokensBefore === "number" && Number.isFinite(prep.tokensBefore) ? prep.tokensBefore : 0,
		details,
	};
}

const installedWrappers = new WeakSet<Function>();

const AUTO_COMPACTION_SUSPEND_AFTER = 3;
const AUTO_COMPACTION_BASE_COOLDOWN_MS = 30_000;

interface AutoCompactionBreakerState {
	consecutiveFailures: number;
	cooldownUntil: number;
	suspended: boolean;
}

const autoCompactionBreakers = new WeakMap<object, AutoCompactionBreakerState>();

function breakerFor(session: object): AutoCompactionBreakerState {
	let state = autoCompactionBreakers.get(session);
	if (!state) {
		state = { consecutiveFailures: 0, cooldownUntil: 0, suspended: false };
		autoCompactionBreakers.set(session, state);
	}
	return state;
}

function resetCompactionBreaker(session: object): void {
	const state = autoCompactionBreakers.get(session);
	if (!state) return;
	state.consecutiveFailures = 0;
	state.cooldownUntil = 0;
	state.suspended = false;
}

function findMethod(session: object, name: string): { owner: object; descriptor: PropertyDescriptor } | undefined {
	let owner: object | null = session;
	let descriptor: PropertyDescriptor | undefined;
	while (owner && !descriptor) {
		descriptor = Object.getOwnPropertyDescriptor(owner, name);
		if (!descriptor) owner = Object.getPrototypeOf(owner);
	}
	return descriptor && owner ? { owner, descriptor } : undefined;
}

function installMethod(
	session: object,
	name: string,
	owner: object,
	descriptor: PropertyDescriptor,
	value: Function,
): void {
	Object.defineProperty(session, name, {
		...(owner === session ? descriptor : { configurable: true, writable: true, enumerable: false }),
		value,
	});
}

function installAutoCompactionYield(session: object, isPending?: () => boolean): void {
	try {
		const target = findMethod(session, "_runAutoCompaction");
		const original = target?.descriptor.value;
		if (!target || typeof original !== "function" || original.length !== 2) return;
		if (installedWrappers.has(original)) return;
		function yielding(this: unknown, reason: unknown, ...rest: unknown[]) {
			if (reason === "threshold") {
				if (isPending?.()) return false;
				const state = autoCompactionBreakers.get(session);
				if (state && (state.suspended || Date.now() < state.cooldownUntil)) return false;
			}
			return original.call(this, reason, ...rest);
		}
		installMethod(session, "_runAutoCompaction", target.owner, target.descriptor, yielding);
		installedWrappers.add(yielding);
	} catch {

	}
}

export function installCompactionInstructions(session: unknown, options?: CompactionInstructionsOptions): boolean {
	if (!session || typeof session !== "object") return false;
	try {
		const target = findMethod(session, "_runDefaultCompaction");
		if (!target) return false;
		const { owner, descriptor } = target;
		const original = descriptor.value;
		if (typeof original !== "function") return false;
		if (installedWrappers.has(original)) return true;
		if (original.length !== 5) return false;
		const getEvidenceIndex = options?.getEvidenceIndex;
		const takeProvidedSummary = options?.takeProvidedSummary;
		const manager = (session as { sessionManager?: { getSessionFile?: unknown } }).sessionManager;

		const canRecover = typeof manager?.getSessionFile === "function";

		const withEnrichment = (result: unknown): unknown | Promise<unknown> => {
			if (!getEvidenceIndex && !canRecover) return result;
			return Promise.resolve(result).then(async (compaction: unknown) => {
				if (!compaction || typeof compaction !== "object" || !("summary" in compaction)) return compaction;
				if (typeof compaction.summary !== "string") return compaction;
				const [index, recovery] = await Promise.all([
					getEvidenceIndex ? getEvidenceIndex() : Promise.resolve(""),
					canRecover ? buildContextRecoveryBlock(session, compaction) : Promise.resolve(""),
				]);
				const parts = [index.trim(), recovery.trim()].filter(Boolean);
				if (!parts.length) return compaction;
				const base = recovery.trim() ? stripRecoveryBlocks(compaction.summary) : compaction.summary;
				return { ...compaction, summary: `${base}\n\n${parts.join("\n\n")}` };
			});
		};

		const onAutoCompactionFailure = options?.onAutoCompactionFailure;
		const sessionObj = session as object;
		const withBreaker = (result: unknown, signal: unknown, reason: unknown): unknown | Promise<unknown> =>
			Promise.resolve(result).then(
				(compaction) => {
					if (
						compaction &&
						typeof compaction === "object" &&
						typeof (compaction as { summary?: unknown }).summary === "string" &&
						(compaction as { summary: string }).summary.trim().length > 0
					) {
						resetCompactionBreaker(sessionObj);
					}
					return compaction;
				},
				(err: unknown) => {
					const aborted = Boolean((signal as { aborted?: boolean } | undefined)?.aborted);
					if (!aborted) {
						const state = breakerFor(sessionObj);
						state.consecutiveFailures += 1;
						state.suspended = state.consecutiveFailures >= AUTO_COMPACTION_SUSPEND_AFTER;
						const cooldownMs = state.suspended
							? 0
							: AUTO_COMPACTION_BASE_COOLDOWN_MS * 2 ** (state.consecutiveFailures - 1);
						state.cooldownUntil = state.suspended ? 0 : Date.now() + cooldownMs;
						onAutoCompactionFailure?.({
							consecutiveFailures: state.consecutiveFailures,
							suspended: state.suspended,
							cooldownMs,
							reason: typeof reason === "string" && reason.trim() ? reason.trim() : "auto",
							error: err instanceof Error ? err.message : String(err),
						});
					}
					throw err;
				},
			);

		function wrapped(
			this: unknown,
			preparation: unknown,
			model: unknown,
			instructions: unknown,
			signal: unknown,
			reason: unknown,
			...rest: unknown[]
		) {

			const provided = takeProvidedSummary?.();
			if (typeof provided === "string" && provided.trim()) {
				const summary = provided.trim();
				return withBreaker(
					Promise.resolve().then(() => withEnrichment(buildProvidedCompaction(preparation, summary))),
					signal,
					reason,
				);
			}
			const result = original.call(
				this,
				preparation,
				model,
				typeof instructions === "string" || instructions === undefined
					? appendCompactionInstructions(instructions)
					: instructions,
				signal,
				reason,
				...rest,
			);
			return withBreaker(withEnrichment(result), signal, reason);
		}
		installMethod(session, "_runDefaultCompaction", owner, descriptor, wrapped);
		installedWrappers.add(wrapped);
		installAutoCompactionYield(session, options?.isCheckpointPending);
		return true;
	} catch {
		return false;
	}
}

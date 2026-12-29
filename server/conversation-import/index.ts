import { randomUUID } from "node:crypto";
import type { UiMessage } from "../../shared/protocol.js";
import type { UniversalConversation } from "../universal/universal-types.js";
import { UniversalSessionStore } from "../universal/session-store.js";
import { normalizePathKey } from "../core/runtime/projects-schema.js";
import { parseExportedTranscript } from "./export.js";
import { agyImportSource } from "./engines/agy.js";
import { claudeImportSource } from "./engines/claude.js";
import { codexImportSource } from "./engines/codex.js";
import { dshImportSource } from "./engines/dsh.js";
import { opencodeImportSource } from "./engines/opencode.js";
import { piImportSource } from "./engines/pi.js";
import {
	IMPORT_ENGINES,
	type ImportEngineId,
	type ImportSessionMeta,
	type ImportSource,
} from "../../shared/conversation-import-types.js";

export { IMPORT_ENGINES, isImportEngineId } from "../../shared/conversation-import-types.js";
export type { ImportEngineId, ImportSessionMeta, ImportSource } from "../../shared/conversation-import-types.js";

export const MAX_SCAN_SESSIONS = 200;
export const MAX_IMPORT_PER_REQUEST = 100;

const SOURCES: Record<ImportEngineId, ImportSource> = {
	claude: claudeImportSource,
	codex: codexImportSource,
	agy: agyImportSource,
	opencode: opencodeImportSource,
	dsh: dshImportSource,
	pi: piImportSource,
};

export interface ImportEngineInfo {
	engine: ImportEngineId;

	available: boolean;
}

export function importEngineInfos(): ImportEngineInfo[] {
	return IMPORT_ENGINES.map((engine) => ({ engine, available: SOURCES[engine].available() }));
}

export type ImportStatus = "new" | "behind" | "same";

export interface ImportCandidate extends ImportSessionMeta {

	importedId?: string;

	status: ImportStatus;
}

export interface ScanOptions {
	dataDir: string;
	engine: ImportEngineId;

	cwd?: string;
	limit?: number;
}

export interface ScanResult {
	engine: ImportEngineId;
	available: boolean;
	candidates: ImportCandidate[];

	warning?: string;
}

function clampLimit(value: number | undefined, max: number, fallback: number): number {
	if (!Number.isFinite(value ?? NaN)) return fallback;
	return Math.max(1, Math.min(max, Math.floor(value as number)));
}

function existingByDriverSession(store: UniversalSessionStore, cwd: string): Map<string, UniversalConversation> {
	const map = new Map<string, UniversalConversation>();
	for (const conv of store.listConversations(cwd)) {
		if (conv.driverSessionId) map.set(conv.driverSessionId, conv);
	}
	return map;
}

function statusOf(meta: ImportSessionMeta, existing: UniversalConversation | undefined): ImportStatus {
	if (!existing) return "new";

	return (existing.updatedAt ?? 0) + 1000 < meta.updatedAt ? "behind" : "same";
}

export async function scanImportCandidates(options: ScanOptions): Promise<ScanResult> {
	const limit = clampLimit(options.limit, MAX_SCAN_SESSIONS, MAX_SCAN_SESSIONS);
	const source = SOURCES[options.engine];
	if (!source.available()) {
		return { engine: options.engine, available: false, candidates: [] };
	}
	let listed: ImportSessionMeta[];
	try {
		listed = await source.list(limit);
	} catch (error) {
		return {
			engine: options.engine,
			available: true,
			candidates: [],
			warning: error instanceof Error ? error.message : String(error),
		};
	}
	const wanted = options.cwd ? normalizePathKey(options.cwd) : "";
	const filtered = listed.filter((meta) => {
		if (!meta.cwd) return false;
		if (wanted && normalizePathKey(meta.cwd) !== wanted) return false;
		return true;
	});
	const store = new UniversalSessionStore(options.dataDir, options.engine);
	const cache = new Map<string, Map<string, UniversalConversation>>();
	const candidates: ImportCandidate[] = [];
	for (const meta of filtered) {
		const cwdKey = normalizePathKey(meta.cwd);
		let index = cache.get(cwdKey);
		if (!index) {
			index = existingByDriverSession(store, meta.cwd);
			cache.set(cwdKey, index);
		}
		const existing = index.get(meta.externalId);
		candidates.push({
			...meta,
			...(existing ? { importedId: existing.id } : {}),
			status: statusOf(meta, existing),
		});
	}
	candidates.sort((a, b) => b.updatedAt - a.updatedAt);
	return { engine: options.engine, available: true, candidates };
}

export interface ApplyImportOptions {
	dataDir: string;
	engine: ImportEngineId;
	externalIds: readonly string[];
}

export interface AppliedImport {
	externalId: string;
	id: string;
	title: string;
	cwd: string;

	status: ImportStatus;
	messages: number;
}

export interface ApplyImportResult {
	engine: ImportEngineId;
	applied: AppliedImport[];
	failed: { externalId: string; error: string }[];
}

export async function applyConversationImport(options: ApplyImportOptions): Promise<ApplyImportResult> {
	const source = SOURCES[options.engine];
	const wanted = new Set(options.externalIds.slice(0, MAX_IMPORT_PER_REQUEST));
	const result: ApplyImportResult = { engine: options.engine, applied: [], failed: [] };
	if (wanted.size === 0) return result;
	if (!source.available()) {
		for (const externalId of wanted) result.failed.push({ externalId, error: "engine store not found" });
		return result;
	}
	const scanned = await scanImportCandidates({ dataDir: options.dataDir, engine: options.engine });
	const byId = new Map(scanned.candidates.map((candidate) => [candidate.externalId, candidate]));
	const store = new UniversalSessionStore(options.dataDir, options.engine);
	const existingCache = new Map<string, Map<string, UniversalConversation>>();
	for (const externalId of wanted) {
		const meta = byId.get(externalId);
		if (!meta) {
			result.failed.push({ externalId, error: "session not found in engine store" });
			continue;
		}
		const cwdKey = normalizePathKey(meta.cwd);
		let index = existingCache.get(cwdKey);
		if (!index) {
			index = existingByDriverSession(store, meta.cwd);
			existingCache.set(cwdKey, index);
		}
		const existing = index.get(externalId);
		const status = statusOf(meta, existing);
		if (status === "same") {
			result.applied.push({
				externalId,
				id: existing!.id,
				title: existing!.title,
				cwd: meta.cwd,
				status,
				messages: existing!.messages.length,
			});
			continue;
		}
		let messages: UiMessage[];
		try {
			messages = await source.read(meta);
		} catch (error) {
			result.failed.push({
				externalId,
				error: error instanceof Error ? error.message : String(error),
			});
			continue;
		}
		if (messages.length === 0) {
			result.failed.push({ externalId, error: "transcript has no readable messages" });
			continue;
		}
		const conv: UniversalConversation = {
			engine: options.engine,
			cwd: meta.cwd,
			id: existing?.id ?? randomUUID(),
			title: existing?.title || meta.title || "Imported conversation",
			driverSessionId: externalId,
			createdAt: existing?.createdAt ?? (meta.createdAt || meta.updatedAt || Date.now()),
			updatedAt: Math.max(meta.updatedAt || 0, existing?.updatedAt ?? 0, messages[messages.length - 1]?.timestamp ?? 0),
			messages,
			...(existing?.pinned ? { pinned: true } : {}),
		};
		try {
			await store.saveConversation(meta.cwd, conv);
		} catch (error) {
			result.failed.push({ externalId, error: error instanceof Error ? error.message : String(error) });
			continue;
		}
		index.set(externalId, conv);
		result.applied.push({
			externalId,
			id: conv.id,
			title: conv.title,
			cwd: meta.cwd,
			status,
			messages: messages.length,
		});
	}
	return result;
}

export interface ImportNeutralOptions {
	readonly dataDir: string;
	readonly engine: string;
	readonly cwd: string;
	readonly text: string;
	readonly title?: string;
}

export interface ImportNeutralResult {
	readonly id: string;
	readonly title: string;
	readonly messages: number;
}

export const MAX_NEUTRAL_TEXT_BYTES = 4 * 1024 * 1024;

export async function importNeutralTranscript(options: ImportNeutralOptions): Promise<ImportNeutralResult> {
	if (options.text.length > MAX_NEUTRAL_TEXT_BYTES) {
		throw new Error(`neutral transcript is too large (> ${MAX_NEUTRAL_TEXT_BYTES} bytes)`);
	}

	const messages = parseExportedTranscript(options.text, "neutral");
	if (messages.length === 0) throw new Error("neutral transcript has no readable messages");

	const store = new UniversalSessionStore(options.dataDir, options.engine);
	const firstUser = messages.find((message) => message.role === "user");
	const title =
		options.title?.trim() ||
		(typeof firstUser?.content?.[0] === "object" && firstUser.content[0]?.type === "text"
			? String(firstUser.content[0].text).slice(0, 80)
			: "Imported transcript");
	const now = Date.now();
	const conv: UniversalConversation = {
		engine: options.engine,
		cwd: options.cwd,
		id: randomUUID(),
		title,
		createdAt: messages[0]?.timestamp ?? now,
		updatedAt: messages.at(-1)?.timestamp ?? now,
		messages,

		pendingContextRebuild: true,
	};
	await store.saveConversation(options.cwd, conv);
	return { id: conv.id, title: conv.title, messages: messages.length };
}

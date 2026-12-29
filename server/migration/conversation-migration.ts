import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDefaultConversationTitle } from "../../shared/session.js";
import { normalizePathKey } from "../core/runtime/projects-schema.js";
import type { UniversalConversation } from "../universal/universal-types.js";

export interface UniversalSessionStoreLike {
	listAllConversations(): UniversalConversation[];
	saveConversation(cwd: string, conv: UniversalConversation): Promise<void>;

	importAllLegacyConversations(): { imported: number; pending: number };
}

export interface PiSessionTitlesLike {
	findFileByPathOrId(key: string): string | undefined;
	readTitle(file: string): Promise<string | undefined> | string | undefined;
	writeTitle(file: string, title: string): Promise<void>;
}

export interface ConversationMigrationDeps {
	stateDir: string;

	clientStateFile?: string;

	sessionStores?: UniversalSessionStoreLike[];

	piSessions?: PiSessionTitlesLike;
	logger?: (msg: string) => void;
}

export interface ConversationMigrationReport {
	skipped: boolean;
	reason?: string;
	legacyTitlesFound: number;
	universalTitlesRestored: number;
	piTitlesRestored: number;
	legacySessionsImported: number;
	legacySessionsPending: number;
	backupFile?: string;
	migratedAt?: string;
}

interface MigrationMarker {
	version: 1;
	completedAt: string;
	stats: Omit<ConversationMigrationReport, "skipped" | "reason" | "migratedAt">;
}

interface LegacyTitleEntry {
	convKey: string;
	normCwd: string;
	title: string;
}

export function migrationMarkerPath(stateDir: string): string {
	return join(stateDir, "conversation-migration-v1.json");
}

function atomicWriteJson(filePath: string, data: unknown): void {
	mkdirSync(dirname(filePath), { recursive: true });
	const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
	writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
	renameSync(tmp, filePath);
}

function log(deps: ConversationMigrationDeps, msg: string): void {
	try {
		deps.logger?.(`[conversation-migration] ${msg}`);
	} catch {

	}
}

function firstUserText(conv: UniversalConversation): string {
	const msgs = Array.isArray(conv.messages) ? conv.messages : [];
	for (const m of msgs) {
		const msg = m as { role?: unknown; content?: unknown };
		if (msg.role !== "user") continue;
		if (typeof msg.content === "string") {
			const text = msg.content.trim();
			if (text) return text;
			continue;
		}
		if (Array.isArray(msg.content)) {
			const text = msg.content
				.map((part) =>
					part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
						? (part as { text: string }).text
						: "",
				)
				.join(" ")
				.trim();
			if (text) return text;
		}
	}
	return "";
}

function isOverridableTitle(current: string | undefined, conv?: UniversalConversation): boolean {
	const t = (current ?? "").trim();
	if (isDefaultConversationTitle(t)) return true;
	if (conv) {
		const first = firstUserText(conv);
		if (first && (first.slice(0, 20) === t || first.slice(0, 30) === t || first.slice(0, 40) === t)) return true;
	}
	return false;
}

function looksLikePathKey(key: string): boolean {
	return /\.jsonl$/i.test(key) || /^[a-zA-Z]:[\\/]/.test(key) || key.startsWith("/") || key.startsWith("\\\\");
}

function resolvePiFile(key: string, pi: PiSessionTitlesLike): string | undefined {
	const candidates = [key];
	if (key.includes("/") || key.includes("\\")) {
		candidates.push(key.replace(/\//g, "\\"), key.replace(/\\/g, "/"));
	}
	for (const candidate of candidates) {
		try {
			const found = pi.findFileByPathOrId(candidate);
			if (found) return found;
		} catch {

		}
	}
	return undefined;
}

function readLegacyTitles(
	clientStateFile: string,
	deps: ConversationMigrationDeps,
): { entries: LegacyTitleEntry[]; raw: Record<string, Record<string, string>> } {
	const raw: Record<string, Record<string, string>> = {};
	const entries: LegacyTitleEntry[] = [];
	if (!existsSync(clientStateFile)) return { entries, raw };
	try {
		const parsed = JSON.parse(readFileSync(clientStateFile, "utf8")) as Record<string, unknown>;
		const globalEntry = (parsed?.__global__ ?? {}) as Record<string, unknown>;
		const st = globalEntry.sessionTitles;
		if (!st || typeof st !== "object" || Array.isArray(st)) return { entries, raw };
		for (const [cwdKey, map] of Object.entries(st as Record<string, unknown>)) {
			if (!map || typeof map !== "object" || Array.isArray(map)) continue;
			const cleaned: Record<string, string> = {};
			for (const [convKey, title] of Object.entries(map as Record<string, unknown>)) {
				if (typeof title !== "string") continue;
				const trimmed = title.trim();
				if (!trimmed) continue;
				cleaned[convKey] = trimmed;
				entries.push({ convKey, normCwd: cwdKey, title: trimmed });
			}
			if (Object.keys(cleaned).length > 0) raw[cwdKey] = cleaned;
		}
	} catch (err) {
		log(deps, `client-state unreadable, treating sessionTitles as empty: ${String(err)}`);
		return { entries: [], raw: {} };
	}
	return { entries, raw };
}

function collectConversations(stores: readonly UniversalSessionStoreLike[], deps: ConversationMigrationDeps) {
	const out: Array<{ store: UniversalSessionStoreLike; conv: UniversalConversation }> = [];
	for (const store of stores) {
		let list: UniversalConversation[] = [];
		try {
			list = store.listAllConversations();
		} catch (err) {
			log(deps, `listAllConversations failed: ${String(err)}`);
			continue;
		}
		if (!Array.isArray(list)) continue;
		for (const conv of list) {
			if (conv && typeof conv.id === "string") out.push({ store, conv });
		}
	}
	return out;
}

export async function migrateLegacyConversations(
	deps: ConversationMigrationDeps,
	opts?: { force?: boolean; overwriteExisting?: boolean },
): Promise<ConversationMigrationReport> {
	const stateDir = deps.stateDir;
	const clientStateFile = deps.clientStateFile || join(stateDir, "client-state.json");
	const markerFile = migrationMarkerPath(stateDir);
	const backupFile = `${clientStateFile}.pre-conv-migration-v1.bak`;
	const titlesBackupFile = join(stateDir, "session-titles-legacy-backup.json");

	const emptyReport = (over: Partial<ConversationMigrationReport> = {}): ConversationMigrationReport => ({
		skipped: false,
		legacyTitlesFound: 0,
		universalTitlesRestored: 0,
		piTitlesRestored: 0,
		legacySessionsImported: 0,
		legacySessionsPending: 0,
		...over,
	});

	if (!opts?.force && existsSync(markerFile)) {
		try {
			const marker = JSON.parse(readFileSync(markerFile, "utf8")) as Partial<MigrationMarker>;
			if (marker && marker.version === 1) {
				return emptyReport({ skipped: true, reason: "already_migrated", migratedAt: marker.completedAt });
			}
		} catch (err) {
			log(deps, `marker unreadable, re-running migration: ${String(err)}`);
		}
	}

	const stores = deps.sessionStores ?? [];
	const { entries: legacyEntries, raw: rawTitles } = readLegacyTitles(clientStateFile, deps);

	let sessionsImported = 0;
	let sessionsPending = 0;
	for (const store of stores) {
		try {
			const res = store.importAllLegacyConversations();
			sessionsImported += res?.imported ?? 0;
			sessionsPending += res?.pending ?? 0;
		} catch (err) {
			log(deps, `importAllLegacyConversations failed: ${String(err)}`);
		}
	}

	if (legacyEntries.length === 0 && sessionsImported === 0 && sessionsPending === 0) {
		return emptyReport({ skipped: true, reason: "no_legacy_data", migratedAt: new Date().toISOString() });
	}

	try {
		mkdirSync(stateDir, { recursive: true });
		if (existsSync(clientStateFile) && !existsSync(backupFile)) {
			const tmpBak = `${backupFile}.${process.pid}.tmp`;
			copyFileSync(clientStateFile, tmpBak);
			renameSync(tmpBak, backupFile);
		}
		if (!existsSync(titlesBackupFile)) atomicWriteJson(titlesBackupFile, rawTitles);
	} catch (err) {
		log(deps, `backup warning: ${String(err)}`);
	}

	const report = emptyReport({
		legacyTitlesFound: legacyEntries.length,
		legacySessionsImported: sessionsImported,
		legacySessionsPending: sessionsPending,
		backupFile: existsSync(backupFile) ? backupFile : undefined,
	});
	const overwrite = opts?.overwriteExisting === true;

	const conversations = collectConversations(stores, deps);
	const byId = new Map<string, Array<{ store: UniversalSessionStoreLike; conv: UniversalConversation }>>();
	for (const item of conversations) {
		const arr = byId.get(item.conv.id) ?? [];
		arr.push(item);
		byId.set(item.conv.id, arr);
	}
	const pendingWrites = new Map<UniversalConversation, { store: UniversalSessionStoreLike; title: string }>();
	for (const entry of legacyEntries) {
		if (looksLikePathKey(entry.convKey)) continue;
		const hits = byId.get(entry.convKey) ?? [];
		const targets =
			hits.length <= 1
				? hits
				: hits.filter((h) => normalizePathKey(h.conv.cwd || "") === normalizePathKey(entry.normCwd));
		for (const { store, conv } of targets) {
			if (pendingWrites.has(conv)) continue;
			if (!overwrite && !isOverridableTitle(conv.title, conv)) continue;
			pendingWrites.set(conv, { store, title: entry.title });
		}
	}
	for (const [conv, { store, title }] of pendingWrites) {
		try {
			await store.saveConversation(conv.cwd || "", { ...conv, title });
			report.universalTitlesRestored++;
		} catch (err) {
			log(deps, `saveConversation failed for ${conv.id}: ${String(err)}`);
		}
	}

	if (deps.piSessions) {
		for (const entry of legacyEntries) {
			if (!looksLikePathKey(entry.convKey)) continue;
			try {
				const file = resolvePiFile(entry.convKey, deps.piSessions);
				if (!file || !existsSync(file)) continue;
				const currentTitle = await deps.piSessions.readTitle(file);
				if (!overwrite && !isOverridableTitle(currentTitle)) continue;
				await deps.piSessions.writeTitle(file, entry.title);
				report.piTitlesRestored++;
			} catch (err) {
				log(deps, `pi title restore failed for ${entry.convKey}: ${String(err)}`);
			}
		}
	}

	const migratedAt = new Date().toISOString();
	report.migratedAt = migratedAt;
	const marker: MigrationMarker = {
		version: 1,
		completedAt: migratedAt,
		stats: {
			legacyTitlesFound: report.legacyTitlesFound,
			universalTitlesRestored: report.universalTitlesRestored,
			piTitlesRestored: report.piTitlesRestored,
			legacySessionsImported: report.legacySessionsImported,
			legacySessionsPending: report.legacySessionsPending,
			...(report.backupFile ? { backupFile: report.backupFile } : {}),
		},
	};
	try {
		atomicWriteJson(markerFile, marker);
	} catch (err) {
		log(deps, `failed to write migration marker: ${String(err)}`);
		throw err;
	}

	return report;
}

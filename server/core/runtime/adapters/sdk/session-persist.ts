import { existsSync, mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { CURRENT_SESSION_VERSION, SessionManager } from "@earendil-works/pi-coding-agent";

interface SessionManagerInternals {
	isPersisted?(): boolean;
	getSessionId?(): string;
	getSessionDir?(): string;
	setSessionFile?(file: string): void;

	fileEntries?: unknown[];

	persist?: boolean;

	flushed?: boolean;
	sessionDir?: string;
}

function managerOf(session: unknown): SessionManagerInternals | undefined {
	if (!session || typeof session !== "object") return undefined;
	const manager = (session as { sessionManager?: unknown }).sessionManager;
	return manager && typeof manager === "object" ? (manager as SessionManagerInternals) : undefined;
}

export function isPersistedSession(session: unknown): boolean {
	return managerOf(session)?.isPersisted?.() === true;
}

export interface PersistSessionFileInput {

	session: unknown;

	sessionBaseDir: string;

	cwd: string;
}

export async function persistSessionFile(input: PersistSessionFileInput): Promise<string> {
	const manager = managerOf(input.session);
	if (!manager) throw new Error("这个会话没有 SDK sessionManager，无法落盘（fail-closed）");
	const sessionDir = SessionManager.create(input.sessionBaseDir).getSessionDir();
	if (!existsSync(sessionDir)) mkdirSync(sessionDir, { recursive: true });

	const timestamp = new Date().toISOString();
	const fileTimestamp = timestamp.replace(/[:.]/g, "-");
	const sessionId = manager.getSessionId?.() || randomUUID();
	const sessionFile = join(sessionDir, `${fileTimestamp}_${sessionId}.jsonl`);

	const entries = Array.isArray(manager.fileEntries) ? manager.fileEntries : [];
	const hasHeader = entries.some((entry) => (entry as { type?: unknown } | undefined)?.type === "session");
	const header = { type: "session", version: CURRENT_SESSION_VERSION, id: sessionId, timestamp, cwd: input.cwd };
	const lines = (hasHeader ? entries : [header, ...entries]).map((entry) => JSON.stringify(entry));
	await writeFile(sessionFile, `${lines.join("\n")}\n`, "utf8");

	manager.setSessionFile?.(sessionFile);
	manager.sessionDir = sessionDir;
	manager.persist = true;
	manager.flushed = true;
	return sessionFile;
}

export function sessionDirOfBase(sessionBaseDir: string): string {
	return SessionManager.create(sessionBaseDir).getSessionDir();
}

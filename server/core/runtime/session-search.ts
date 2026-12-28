import * as fsPromises from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";
import { basename, join, resolve, sep } from "node:path";
import type { SessionInfo } from "@earendil-works/pi-coding-agent";
import type { MessageAnchor } from "../../../shared/protocol.js";
import { sessionLines, mapSessionsConcurrent } from "./session-scan.js";
import { isVisibleOnBranch, selectSessionBranch } from "./session-projection.js";
import { restoreWorkspaceUriFromSessionDir } from "./remote-workspace.js";
import { isValidSessionIdShape } from "./session-id-shape.js";
export { mapSessionsConcurrent } from "./session-scan.js";

export const MAX_TRANSCRIPT_SCAN_BYTES = 16 * 1024 * 1024;

export const MAX_SEARCH_TEXT_CHARS = 256 * 1024;

export function sessionMatchesMetadata(q: string, s: SessionInfo): boolean {
	if (s.name && s.name.toLowerCase().includes(q)) return true;
	if (basename(s.path).toLowerCase().includes(q)) return true;
	if (s.firstMessage.toLowerCase().includes(q)) return true;
	return false;
}

export function messageSearchText(m: { content?: unknown }): string {
	const c = m.content;
	if (typeof c === "string") return c;
	if (!Array.isArray(c)) return "";
	const parts: string[] = [];
	for (const b of c) {
		if (!b || typeof b !== "object") continue;
		const blk = b as { type?: unknown; text?: unknown };
		if (blk.type === "text" && typeof blk.text === "string") parts.push(blk.text);
	}
	return parts.join("\n");
}

export interface SessionSearchMatch {
	matched: boolean;
	anchors: MessageAnchor[];
}

/** 增量扫描时每条记录只需留这些字段：叶链判定（id/parentId/type/timestamp/customType）+ 命中。 */
interface ScanEntry {
	[key: string]: unknown;
	id?: string;
	parentId?: string | null;
	type?: string;
	customType?: string;
	timestamp?: string;
	/** context_edit 专用：被编辑的目标 + null 表示抹掉（不存替换后的正文）。 */
	targetId?: string;
	replacement?: unknown;
	role?: "user" | "assistant";
	messageTimestamp?: number;
}

/**
 * 会话内检索：流式扫完整份文件（叶链要扫完才能判定），再按投影口径过滤。
 * 只留轻量记录（不保留消息正文），所以不受整份文件字节数限制；
 * 但也不能在命中满 cap 时提前 break——那会把后续条目从叶链判定里漏掉。
 */
export async function scanSessionForSearch(
	filePath: string,
	query: string,
	cap = 10,
	signal?: AbortSignal,
): Promise<SessionSearchMatch> {
	signal?.throwIfAborted();
	const result: SessionSearchMatch = { matched: false, anchors: [] };
	const q = query.trim().toLowerCase();
	if (!q) return result;
	const limit = Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : 10;
	const scanned: ScanEntry[] = [];
	try {
		for await (const line of sessionLines(filePath, signal)) {
			let entry: {
				type?: unknown;
				id?: unknown;
				parentId?: unknown;
				customType?: unknown;
				timestamp?: unknown;
				message?: { role?: unknown; content?: unknown; timestamp?: unknown };
			};
			try {
				entry = JSON.parse(line);
			} catch {
				continue;
			}
			if (!entry || typeof entry !== "object") continue;
			// 所有条目都要进叶链（压缩/标签条目也是消息的父节点），只不保留正文。
			const record: ScanEntry = {};
			if (typeof entry.id === "string") record.id = entry.id;
			if (typeof entry.parentId === "string" || entry.parentId === null) record.parentId = entry.parentId;
			if (typeof entry.type === "string") record.type = entry.type;
			if (typeof entry.customType === "string") record.customType = entry.customType;
			if (typeof entry.timestamp === "string") record.timestamp = entry.timestamp;
			if (entry.type === "context_edit") {
				const edit = entry as { targetId?: unknown; replacement?: unknown };
				if (typeof edit.targetId === "string") record.targetId = edit.targetId;
				record.replacement = edit.replacement === null ? null : {};
			}
			if (entry.type === "message") {
				const message = entry.message;
				if (message?.role === "user" || message?.role === "assistant") {
					if (messageSearchText(message).toLowerCase().includes(q)) {
						record.role = message.role;
						if (typeof message.timestamp === "number" && Number.isFinite(message.timestamp)) {
							record.messageTimestamp = message.timestamp;
						}
					}
				}
			}
			scanned.push(record);
		}
	} catch {
		signal?.throwIfAborted();
	}
	signal?.throwIfAborted();
	const branch = selectSessionBranch(scanned);
	for (const record of scanned) {
		if (!record.role) continue;
		if (!isVisibleOnBranch(branch, record.id)) continue;
		result.matched = true;
		if (typeof record.messageTimestamp === "number" && result.anchors.length < limit) {
			result.anchors.push({ role: record.role, timestamp: record.messageTimestamp });
		}
		if (result.anchors.length >= limit) break;
	}
	return result;
}

export async function collectSessionAnchors(
	filePath: string,
	q: string,
	cap = 10,
	signal?: AbortSignal,
): Promise<MessageAnchor[]> {
	return (await scanSessionForSearch(filePath, q, cap, signal)).anchors;
}

export async function searchSessions(
	sessions: readonly SessionInfo[],
	query: string,
	options: { concurrency?: number; anchorCap?: number; signal?: AbortSignal } = {},
): Promise<Array<{ session: SessionInfo; anchors: MessageAnchor[] }>> {
	const q = query.trim().toLowerCase();
	const results = await mapSessionsConcurrent(
		sessions,
		async (session) => {
			const scan = q
				? await scanSessionForSearch(session.path, q, options.anchorCap, options.signal)
				: { matched: true, anchors: [] };
			return scan.matched || sessionMatchesMetadata(q, session) ? { session, anchors: scan.anchors } : null;
		},
		options.concurrency ?? 4,
		options.signal,
	);
	return results.filter((result): result is NonNullable<typeof result> => result !== null);
}

export function piSessionsRoot(): string | undefined {
	return process.env.PI_CODING_AGENT_SESSION_DIR || undefined;
}

export function isInsideSessionsDir(agentDir: string, targetPath: string): boolean {
	const fold = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);
	const abs = fold(resolve(targetPath));
	const roots = [fold(resolve(agentDir, "sessions")), fold(resolve(agentDir, "bot-sessions"))];
	const extra = piSessionsRoot();
	if (extra) roots.push(fold(resolve(extra)));
	return roots.some((root) => abs.startsWith(root + sep));
}

/**
 * 按稳定会话 id（转录文件名里的 `<sessionId>`，支持 UUID 与 `sched-*` 等合法 id）找 pi 转录文件：
 * 会话没加载 / 进程重启后，只知道 session id 时用它定位（深链接恢复、子代理完成通知回投）。
 * 同一 id 存在多份历史转录时返回最近修改的那一份，避免恢复到旧记录。
 */
export async function findSessionFileBySessionId(sessionId: string, agentDir: string): Promise<string | undefined> {
	const raw = String(sessionId ?? "").trim();
	if (!isValidSessionIdShape(raw)) return undefined;
	const suffix = `_${raw.toLowerCase()}.jsonl`;
	const roots = [join(agentDir, "sessions"), join(agentDir, "bot-sessions")];
	const extra = piSessionsRoot();
	if (extra) roots.push(extra);
	const pickNewest = async (paths: string[]): Promise<string | undefined> => {
		let best: { path: string; mtimeMs: number } | undefined;
		for (const p of paths) {
			const st = await fsPromises.stat(p).catch(() => undefined);
			if (!st || !st.isFile()) continue;
			if (!best || st.mtimeMs >= best.mtimeMs) best = { path: p, mtimeMs: st.mtimeMs };
		}
		return best?.path;
	};
	for (const root of roots) {
		const entries = await fsPromises.readdir(root, { withFileTypes: true }).catch(() => []);
		const candidates: string[] = [];
		for (const entry of entries) {
			const dirPath = join(root, String(entry.name));
			if (entry.isFile()) {
				if (String(entry.name).toLowerCase().endsWith(suffix)) candidates.push(dirPath);
				continue;
			}
			if (!entry.isDirectory()) continue;
			const files = await fsPromises.readdir(dirPath).catch(() => []);
			for (const name of files) {
				if (name.toLowerCase().endsWith(suffix)) candidates.push(join(dirPath, name));
			}
		}
		const found = await pickNewest(candidates);
		if (found) return found;
	}
	return undefined;
}

/** 在已知会话目录（含子目录）中查找某会话 id 最近的一份转录，供定时任务重启续聊复用原文件。 */
export async function findSessionFileInRoot(sessionId: string, root: string | undefined): Promise<string | undefined> {
	if (!root || !isValidSessionIdShape(sessionId)) return undefined;
	const suffix = `_${sessionId.toLowerCase()}.jsonl`;
	const entries = await fsPromises.readdir(root, { withFileTypes: true }).catch(() => []);
	const candidates: string[] = [];
	for (const entry of entries) {
		const full = join(root, String(entry.name));
		if (entry.isFile() && String(entry.name).toLowerCase().endsWith(suffix)) candidates.push(full);
		else if (entry.isDirectory()) {
			const files = await fsPromises.readdir(full).catch(() => []);
			for (const name of files) {
				if (name.toLowerCase().endsWith(suffix)) candidates.push(join(full, name));
			}
		}
	}
	let best: { path: string; mtimeMs: number } | undefined;
	for (const p of candidates) {
		const st = await fsPromises.stat(p).catch(() => undefined);
		if (!st || !st.isFile()) continue;
		if (!best || st.mtimeMs >= best.mtimeMs) best = { path: p, mtimeMs: st.mtimeMs };
	}
	return best?.path;
}

// 会话 header 读取上限：覆盖带超长 cwd / 附加字段的 header，又不为坏文件扫全盘。
export const MAX_SESSION_HEADER_BYTES = 64 * 1024;

/**
 * 从转录文件里读会话 header 的 cwd。
 *
 * 只认**第一条非空记录**：跳过前导空行、BOM 与 CRLF，分段读取（不再卡在 2KB 硬上限），
 * 并校验该记录确实是 session header（`type === "session"`）——否则返回 null，
 * 不把后续聊天记录里的 cwd 当成会话归属。
 */
export async function readCwdFromSessionHeader(filePath: string): Promise<string | null> {
	let handle: fsPromises.FileHandle | undefined;
	try {
		handle = await fsPromises.open(filePath, "r");
		const decoder = new StringDecoder("utf8");
		const chunk = Buffer.alloc(8 * 1024);
		let offset = 0;
		let pending = "";
		let bomChecked = false;
		while (offset < MAX_SESSION_HEADER_BYTES) {
			const want = Math.min(chunk.length, MAX_SESSION_HEADER_BYTES - offset);
			const { bytesRead } = await handle.read(chunk, 0, want, offset);
			if (bytesRead <= 0) break;
			offset += bytesRead;
			let text = decoder.write(chunk.subarray(0, bytesRead));
			if (!bomChecked && text.length > 0) {
				bomChecked = true;
				if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
			}
			pending += text;
			let nl = pending.indexOf("\n");
			while (nl !== -1) {
				const line = pending.slice(0, nl).trim();
				pending = pending.slice(nl + 1);
				if (line) return parseSessionHeaderCwd(line);
				nl = pending.indexOf("\n");
			}
		}
		// 文件没有结尾换行（或读到上限仍无换行）：把剩下的当第一条非空记录试一次。
		const tail = (pending + decoder.end()).trim();
		return tail ? parseSessionHeaderCwd(tail) : null;
	} catch {
		return null;
	} finally {
		if (handle) await handle.close().catch(() => {});
	}
}

/** 解析一条记录；不是 session header、坏 JSON、没有 cwd 都返回 null。 */
function parseSessionHeaderCwd(line: string): string | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(line);
	} catch {
		return null;
	}
	if (!parsed || typeof parsed !== "object") return null;
	const header = parsed as { type?: unknown; cwd?: unknown };
	if (header.type !== "session") return null;
	return typeof header.cwd === "string" && header.cwd.trim() ? header.cwd : null;
}

/**
 * 转录的**归属目录**（单源）：header 里的 cwd 优先，远程工作区 URI 目录名还原成本地路径兜底。
 *
 * 读不出 header（缺失/损坏/前导垃圾）或 header 没有 cwd 时返回 `null`——**不拿「当前打开的项目」顶上**：
 * 那会把这份转录的历史根和写操作静默落到无关仓库（#1241）。调用方拿到 null 要自己决定
 * 「问用户要目录」还是「只做展示兜底」。
 */
export async function ownerCwdOf(sessionFile: string): Promise<string | null> {
	const raw = await readCwdFromSessionHeader(resolve(sessionFile));
	if (!raw) return null;
	return restoreWorkspaceUriFromSessionDir(raw) || raw;
}

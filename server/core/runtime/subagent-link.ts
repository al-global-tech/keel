import { basename } from "node:path";
import { sessionIdFromFileName } from "./session-id-shape.js";
import { appendFileSync, closeSync, fstatSync, openSync, readSync } from "node:fs";
import { randomBytes } from "node:crypto";

export const SUBAGENT_LINK_CUSTOM_TYPE = "keel/subagent-link";
export const SUBAGENT_UNLINK_CUSTOM_TYPE = "keel/subagent-unlink";
export const SUBAGENT_LINK_VERSION = 1;

const CONTROL_CHARACTERS = /[\x00-\x1f\x7f-\x9f]/;

export interface SubagentLink {
	version: number;
	depth: number;
	createdAt: number;
	parentSessionFile?: string;
	parentSessionId?: string;
	parentConvId?: string;
	runId?: string;
	type?: string;
}

function linkString(value: unknown, cap = 4096): string | undefined {
	if (typeof value !== "string") return undefined;
	const text = value.trim();
	if (!text || text.length > cap || CONTROL_CHARACTERS.test(text)) return undefined;
	return text;
}

export function sessionIdFromSessionFile(file: unknown): string | undefined {
	if (typeof file !== "string" || !file) return undefined;
	return sessionIdFromFileName(basename(file));
}

export function createSubagentLink(input: Partial<SubagentLink> = {}): SubagentLink {
	const link: SubagentLink = {
		version: SUBAGENT_LINK_VERSION,
		depth: Number.isFinite(input.depth) && (input.depth as number) >= 0 ? Math.floor(input.depth as number) : 1,
		createdAt: Number.isFinite(input.createdAt) ? (input.createdAt as number) : Date.now(),
	};
	const parentSessionFile = linkString(input.parentSessionFile);
	const parentSessionId = linkString(input.parentSessionId, 128);
	const parentConvId = linkString(input.parentConvId, 128);
	const runId = linkString(input.runId, 128);
	const type = linkString(input.type, 64);
	if (parentSessionFile) link.parentSessionFile = parentSessionFile;
	if (parentSessionId) link.parentSessionId = parentSessionId;
	if (parentConvId) link.parentConvId = parentConvId;
	if (runId) link.runId = runId;
	if (type) link.type = type;
	return link;
}

export function parseSubagentLink(data: unknown): SubagentLink | undefined {
	if (!data || typeof data !== "object" || Array.isArray(data)) return undefined;
	const raw = data as Record<string, unknown>;
	if (raw.version !== SUBAGENT_LINK_VERSION) return undefined;
	const link = createSubagentLink(raw as Partial<SubagentLink>);
	if (!link.parentSessionFile && !link.parentSessionId) return undefined;
	return link;
}

export const SUBAGENT_CHILD_CUSTOM_TYPE = "keel/subagent-child";
export const SUBAGENT_CHILD_VERSION = 1;

export interface SubagentChildRecord {
	version: number;
	createdAt: number;
	childSessionFile?: string;
	childSessionId?: string;
	runId?: string;
	title?: string;
	removed?: boolean;
}

export function createSubagentChildRecord(input: Partial<SubagentChildRecord> = {}): SubagentChildRecord {
	const rec: SubagentChildRecord = {
		version: SUBAGENT_CHILD_VERSION,
		createdAt: Number.isFinite(input.createdAt) ? (input.createdAt as number) : Date.now(),
	};
	const file = linkString(input.childSessionFile, 4096);
	const id = linkString(input.childSessionId, 128);
	const runId = linkString(input.runId, 128);
	const title = linkString(input.title, 4096);
	if (file) rec.childSessionFile = file;
	if (id) rec.childSessionId = id;
	if (runId) rec.runId = runId;
	if (title) rec.title = title;

	if (input.removed === true) rec.removed = true;
	return rec;
}

export function parseSubagentChildRecord(data: unknown): SubagentChildRecord | undefined {
	if (!data || typeof data !== "object" || Array.isArray(data)) return undefined;
	const raw = data as Record<string, unknown>;
	if (raw.version !== SUBAGENT_CHILD_VERSION) return undefined;
	const rec = createSubagentChildRecord(raw as Partial<SubagentChildRecord>);
	if (!rec.childSessionFile && !rec.childSessionId) return undefined;
	return rec;
}

export interface SubagentUnlinkRecord {
	version: number;
	detachedAt: number;
}

export function createSubagentUnlinkRecord(input: { detachedAt?: number } = {}): SubagentUnlinkRecord {
	return {
		version: SUBAGENT_LINK_VERSION,
		detachedAt: Number.isFinite(input.detachedAt) ? (input.detachedAt as number) : Date.now(),
	};
}

export function subagentLinkOfEntries(entries: unknown): SubagentLink | undefined {
	if (!Array.isArray(entries)) return undefined;
	let link: SubagentLink | undefined;
	for (const entry of entries) {
		const e = entry as { type?: unknown; customType?: unknown; data?: unknown } | undefined;
		if (!e || e.type !== "custom") continue;
		if (e.customType === SUBAGENT_UNLINK_CUSTOM_TYPE) {
			link = undefined;
			continue;
		}
		if (e.customType !== SUBAGENT_LINK_CUSTOM_TYPE) continue;
		const parsed = parseSubagentLink(e.data);
		if (parsed) link = parsed;
	}
	return link;
}

const LINK_SCAN_CHUNK = 1024 * 1024;

export function readSubagentLinkFromFile(file: unknown): SubagentLink | undefined {
	if (typeof file !== "string" || !file) return undefined;
	let fd: number | undefined;
	let link: SubagentLink | undefined;
	const considerLine = (line: Buffer): void => {
		if (!line.length) return;
		const isLink = line.indexOf(SUBAGENT_LINK_CUSTOM_TYPE) >= 0;
		const isUnlink = line.indexOf(SUBAGENT_UNLINK_CUSTOM_TYPE) >= 0;
		if (!isLink && !isUnlink) return;
		try {
			const entry = JSON.parse(line.toString("utf8")) as
				{ type?: unknown; customType?: unknown; data?: unknown } | undefined;
			if (entry?.type !== "custom") return;
			if (entry.customType === SUBAGENT_UNLINK_CUSTOM_TYPE) {
				link = undefined;
				return;
			}
			if (entry.customType !== SUBAGENT_LINK_CUSTOM_TYPE) return;
			const parsed = parseSubagentLink(entry.data);
			if (parsed) link = parsed;
		} catch {

		}
	};
	try {
		fd = openSync(file, "r");
		const buf = Buffer.alloc(LINK_SCAN_CHUNK);
		let pending: Buffer = Buffer.alloc(0);
		let pos = 0;
		for (;;) {
			const n = readSync(fd, buf, 0, LINK_SCAN_CHUNK, pos);
			if (n <= 0) break;
			pos += n;
			const data = pending.length > 0 ? Buffer.concat([pending, buf.subarray(0, n)]) : buf.subarray(0, n);
			let start = 0;
			for (;;) {
				const nl = data.indexOf(0x0a, start);
				if (nl < 0) break;
				considerLine(data.subarray(start, nl));
				start = nl + 1;
			}
			pending = start < data.length ? Buffer.from(data.subarray(start)) : Buffer.alloc(0);
		}
		if (pending.length > 0) considerLine(pending);
	} catch {
		return link;
	} finally {
		if (fd !== undefined) {
			try {
				closeSync(fd);
			} catch {}
		}
	}
	return link;
}

export function appendSubagentCustomEntry(file: string, customType: string, data: unknown): string {
	let parentId: string | undefined;
	let endsWithNewline = true;
	try {
		const fd = openSync(file, "r");
		try {
			const st = fstatSync(fd);
			let window = Math.min(1024 * 1024, st.size);
			while (st.size > 0 && window > 0) {
				const buf = Buffer.alloc(window);
				readSync(fd, buf, 0, window, st.size - window);
				const raw = buf.toString("utf8");
				const lines = raw.split("\n");
				const lastByte = Buffer.alloc(1);
				readSync(fd, lastByte, 0, 1, st.size - 1);
				endsWithNewline = lastByte[0] === 0x0a;
				const skipFirst = st.size - window > 0 ? 1 : 0;
				for (let i = lines.length - 1; i >= skipFirst; i--) {
					const line = lines[i]!.trim();
					if (!line) continue;
					try {
						const o = JSON.parse(line) as { id?: unknown };
						if (o && typeof o.id === "string") {
							parentId = o.id;
							break;
						}
					} catch {}
				}
				if (parentId || window >= st.size) break;
				window = Math.min(st.size, window * 4);
			}
		} finally {
			closeSync(fd);
		}
	} catch {}
	const entry = {
		type: "custom",
		customType,
		data,
		id: randomBytes(4).toString("hex"),
		...(parentId ? { parentId } : {}),
		timestamp: new Date().toISOString(),
	};
	appendFileSync(file, `${endsWithNewline ? "" : "\n"}${JSON.stringify(entry)}\n`, "utf8");
	return entry.id;
}

interface RestorableConversation {
	meta: { parentId?: string; kind?: string };
}

export function restoreSubagentLink(
	conv: RestorableConversation | undefined,
	opened: { getEntries?(): readonly unknown[] } | undefined,
): SubagentLink | undefined {
	if (!conv || !opened || conv.meta?.parentId) return undefined;
	const link = subagentLinkOfEntries(opened.getEntries?.());
	if (!link) return undefined;
	const parentId = link.parentSessionId ?? sessionIdFromSessionFile(link.parentSessionFile) ?? link.parentSessionFile;
	if (!parentId) return undefined;
	conv.meta.parentId = parentId;
	if (conv.meta.kind === "user") conv.meta.kind = "child";
	return link;
}

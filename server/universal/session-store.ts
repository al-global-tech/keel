import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join, sep } from "node:path";
import { createHash } from "node:crypto";
import { writeJsonAtomic, writeJsonAtomicSync } from "../atomic-file.js";
import { normalizePathKey } from "../client-state.js";
import { lastUserMessageAt } from "../core/runtime/domains/history/edited-at.js";
import type { UniversalConversation } from "./universal-types.js";

interface CachedConversationFile {
	mtimeMs: number;
	size: number;
	conv: UniversalConversation;
}

export function cloneUniversalConversation(conv: UniversalConversation): UniversalConversation {
	return structuredClone(conv);
}

export class UniversalSessionStore {
	private readonly baseDir: string;

	private readonly writeChains = new Map<string, Promise<void>>();

	private readonly fileCache = new Map<string, CachedConversationFile>();

	private readonly metadataCache = new Map<string, CachedConversationFile>();

	constructor(
		dataDir: string,
		private readonly engine = "claude",
	) {
		if (!/^[a-zA-Z0-9_-]+$/.test(engine)) throw new Error("Invalid engine namespace");
		this.baseDir = join(dataDir, "universal-sessions", engine);
		try {
			mkdirSync(this.baseDir, { recursive: true });
		} catch {}
	}

	private cwdDir(cwd: string): string {
		const normKey = normalizePathKey(cwd);
		const hash = createHash("sha256").update(normKey).digest("hex").slice(0, 16);
		const dir = join(this.baseDir, hash);
		if (!existsSync(dir)) {
			mkdirSync(dir, { recursive: true });
		}
		return dir;
	}

	private convPath(cwd: string, convId: string): string {
		const safeId = convId.replace(/[^a-zA-Z0-9_-]/g, "_");
		return join(this.cwdDir(cwd), `${safeId}.json`);
	}

	listConversations(cwd: string): UniversalConversation[] {
		this.importLegacy(cwd);
		const dir = this.cwdDir(cwd);
		if (!existsSync(dir)) return [];
		const present = new Set<string>();
		const list: UniversalConversation[] = [];
		for (const file of readdirSync(dir)) {
			if (!file.endsWith(".json")) continue;
			const full = join(dir, file);
			present.add(full);
			const conv = this.readCached(full);
			if (conv) list.push({ ...conv });
		}
		this.pruneDirCache(dir, present);
		return list.sort((a, b) => b.updatedAt - a.updatedAt);
	}

	listAllConversations(): UniversalConversation[] {
		if (!existsSync(this.baseDir)) return [];
		const out: UniversalConversation[] = [];
		try {
			for (const entry of readdirSync(this.baseDir, { withFileTypes: true })) {
				if (!entry.isDirectory()) continue;
				const dir = join(this.baseDir, entry.name);
				let names: string[] = [];
				try {
					names = readdirSync(dir);
				} catch {
					continue;
				}
				for (const file of names) {
					if (!file.endsWith(".json")) continue;
					const conv = this.readCached(join(dir, file));
					if (conv) out.push({ ...conv });
				}
			}
		} catch {}
		return out;
	}

	loadConversation(cwd: string, convId: string): UniversalConversation | null {
		this.importLegacy(cwd);
		const p = this.convPath(cwd, convId);
		const conv = this.readCached(p);
		if (!conv || conv.id !== convId) return null;
		return cloneUniversalConversation(conv);
	}

	findConversationById(convId: string): { cwd?: string; conv: UniversalConversation } | null {
		if (!existsSync(this.baseDir)) return null;
		const safeId = convId.replace(/[^a-zA-Z0-9_-]/g, "_");
		const fileName = `${safeId}.json`;
		try {
			for (const entry of readdirSync(this.baseDir, { withFileTypes: true })) {
				if (!entry.isDirectory()) continue;
				const p = join(this.baseDir, entry.name, fileName);
				const conv = this.readCached(p);
				if (conv && conv.id === convId) {
					return { cwd: conv.cwd, conv: { ...conv } };
				}
			}
		} catch {}
		return null;
	}

	listSubagentConversationsAcrossProjects(): UniversalConversation[] {
		if (!existsSync(this.baseDir)) return [];
		const byId = new Map<string, UniversalConversation>();
		try {
			for (const entry of readdirSync(this.baseDir, { withFileTypes: true })) {
				if (!entry.isDirectory()) continue;
				const dir = join(this.baseDir, entry.name);
				let names: string[] = [];
				try {
					names = readdirSync(dir);
				} catch {
					continue;
				}
				for (const file of names) {

					if (!file.endsWith(".json")) continue;
					const conv = this.readMetadata(join(dir, file));
					if (!conv || !conv.isSubagent || !conv.subagentParentId) continue;
					const prev = byId.get(conv.id);
					if (!prev || (conv.updatedAt ?? 0) >= (prev.updatedAt ?? 0)) byId.set(conv.id, conv);
				}
			}
		} catch {}
		return Array.from(byId.values());
	}

	private readMetadata(file: string): UniversalConversation | undefined {
		try {
			const stat = statSync(file);
			const cached = this.metadataCache.get(file);
			if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return { ...cached.conv };
			const parsed = JSON.parse(readFileSync(file, "utf-8")) as Partial<UniversalConversation> | null;
			if (!parsed || typeof parsed.id !== "string") return undefined;
			const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
			let firstMessage = "";
			for (const message of messages) {
				if (message.role !== "user") continue;
				for (const block of message.content) {
					if (block.type === "text" && typeof (block as { text?: unknown }).text === "string") {
						firstMessage = (block as { text: string }).text;
						break;
					}
				}
				if (firstMessage) break;
			}
			const { messages: _messages, ...scalar } = parsed;
			const conv: UniversalConversation = {
				...scalar,
				id: parsed.id,
				title: parsed.title ?? "",
				createdAt: parsed.createdAt ?? 0,
				updatedAt: parsed.updatedAt ?? 0,
				messages: [],
				messageCount: messages.length,
				firstMessage,
				editedAt: lastUserMessageAt(messages),
			};
			this.metadataCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, conv });
			return { ...conv };
		} catch {
			this.metadataCache.delete(file);
			return undefined;
		}
	}

	saveConversation(cwd: string, conv: UniversalConversation): Promise<void> {
		const file = this.convPath(cwd, conv.id);
		const { messageCount: _messageCount, firstMessage: _firstMessage, editedAt: _editedAt, ...persistable } = conv;
		const data = { ...persistable, cwd: conv.cwd ?? cwd, engine: this.engine };
		return this.enqueueWrite(file, data).then(() => {
			this.rememberSaved(file, data);
		});
	}

	queueWrite(cwd: string, conv: UniversalConversation): void {
		void this.saveConversation(cwd, conv).catch((error) => {
			console.error("[universal] 会话落盘失败：", error);
		});
	}

	private enqueueWrite(file: string, data: unknown): Promise<void> {
		const previous = this.writeChains.get(file) ?? Promise.resolve();

		const next = previous.catch(() => {}).then(() => writeJsonAtomic(file, data));
		const tail = next.catch(() => {});
		this.writeChains.set(file, tail);
		void tail.then(() => {
			if (this.writeChains.get(file) === tail) {
				this.writeChains.delete(file);
			}
		});
		return next;
	}

	private async flushWrites(file: string): Promise<void> {
		for (let tail = this.writeChains.get(file); tail; tail = this.writeChains.get(file)) await tail;
	}

	async flush(): Promise<void> {
		for (let tails = [...this.writeChains.values()]; tails.length > 0; tails = [...this.writeChains.values()])
			await Promise.all(tails);
	}

	importAllLegacyConversations(
		knownEngines: readonly string[] = [],
		unownedEngine = "claude",
	): { imported: number; pending: number } {
		let imported = 0;
		let pending = 0;
		const legacyRoot = join(this.baseDir, "..");
		let names: string[];
		try {
			names = readdirSync(legacyRoot);
		} catch {
			return { imported, pending };
		}
		const skip = new Set([this.engine, ...knownEngines]);
		for (const name of names) {
			if (skip.has(name)) continue;
			const dir = join(legacyRoot, name);
			let files: string[];
			try {
				if (!statSync(dir).isDirectory()) continue;
				files = readdirSync(dir);
			} catch {
				continue;
			}

			if (!files.some((f) => f.endsWith(".json"))) continue;
			for (const file of files) {
				if (!file.endsWith(".json")) continue;
				const path = join(dir, file);
				try {
					const conv = JSON.parse(readFileSync(path, "utf-8")) as UniversalConversation;
					if (!conv || typeof conv.id !== "string" || !Array.isArray(conv.messages)) continue;

					if (conv.engine ? conv.engine !== this.engine : this.engine !== unownedEngine) continue;
					const cwd = typeof conv.cwd === "string" ? conv.cwd : "";
					if (!cwd) {
						pending++;
						continue;
					}
					const dest = this.convPath(cwd, conv.id);
					if (!conv.engine) {
						const marker = `${dest}.legacy-imported`;
						if (existsSync(marker)) continue;
						const importedConv = { ...conv, driverSessionId: undefined };
						if (!existsSync(dest)) {
							this.saveConversationSync(cwd, importedConv);
							imported++;
						}
						if (existsSync(dest)) writeJsonAtomicSync(marker, { imported: true });
						continue;
					}
					if (!existsSync(dest)) {
						this.saveConversationSync(cwd, conv);
						imported++;
					}

					unlinkSync(path);
				} catch {
					pending++;
				}
			}
		}
		return { imported, pending };
	}

	private importLegacy(cwd: string): void {
		const hash = createHash("sha256").update(normalizePathKey(cwd)).digest("hex").slice(0, 16);
		const legacyDir = join(this.baseDir, "..", hash);
		if (!existsSync(legacyDir)) return;
		for (const file of readdirSync(legacyDir)) {
			if (!file.endsWith(".json")) continue;
			const path = join(legacyDir, file);
			try {
				const conv = JSON.parse(readFileSync(path, "utf-8")) as UniversalConversation;
				if ((conv.engine && conv.engine !== this.engine) || !conv.id || !Array.isArray(conv.messages)) continue;
				const dest = this.convPath(cwd, conv.id);
				if (!conv.engine) {
					const marker = `${dest}.legacy-imported`;
					if (existsSync(marker)) continue;
					const imported = { ...conv, driverSessionId: undefined };
					if (!existsSync(dest)) this.saveConversationSync(cwd, imported);
					if (existsSync(dest)) writeJsonAtomicSync(marker, { imported: true });
					continue;
				}
				if (!existsSync(dest)) this.saveConversationSync(cwd, conv);

				unlinkSync(path);
			} catch {}
		}
	}

	private saveConversationSync(cwd: string, conv: UniversalConversation): void {
		const file = this.convPath(cwd, conv.id);
		writeJsonAtomicSync(file, { ...conv, engine: this.engine });
		this.fileCache.delete(file);
		this.metadataCache.delete(file);
	}

	async deleteConversation(cwd: string, convId: string): Promise<void> {
		this.importLegacy(cwd);
		const p = this.convPath(cwd, convId);
		await this.flushWrites(p);
		if (existsSync(p)) {
			try {
				unlinkSync(p);
			} catch {}
		}
		this.fileCache.delete(p);
		this.metadataCache.delete(p);
	}

	async renameConversation(cwd: string, convId: string, title: string): Promise<void> {

		await this.flushWrites(this.convPath(cwd, convId));
		const conv = this.loadConversation(cwd, convId);
		if (conv) {
			conv.title = title;
			conv.updatedAt = Date.now();
			await this.saveConversation(cwd, conv);
		}
	}

	async pinConversation(cwd: string, convId: string, pinned: boolean): Promise<void> {
		await this.flushWrites(this.convPath(cwd, convId));
		const conv = this.loadConversation(cwd, convId);
		if (conv) {
			conv.pinned = pinned;
			await this.saveConversation(cwd, conv);
		}
	}

	private readCached(file: string): UniversalConversation | null {
		let mtimeMs: number;
		let size: number;
		try {
			const st = statSync(file);
			mtimeMs = st.mtimeMs;
			size = st.size;
		} catch {
			this.fileCache.delete(file);
			return null;
		}
		const hit = this.fileCache.get(file);
		if (hit && hit.mtimeMs === mtimeMs && hit.size === size) return hit.conv;
		try {
			const data = JSON.parse(readFileSync(file, "utf-8")) as UniversalConversation;
			if (!data || data.engine !== this.engine || !data.id || !Array.isArray(data.messages)) {
				this.fileCache.delete(file);
				return null;
			}
			this.fileCache.set(file, { mtimeMs, size, conv: data });
			return data;
		} catch {
			this.fileCache.delete(file);
			return null;
		}
	}

	private rememberSaved(file: string, data: UniversalConversation): void {
		try {
			const st = statSync(file);
			this.fileCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, conv: structuredClone(data) });
		} catch {
			this.fileCache.delete(file);
			this.metadataCache.delete(file);
		}
	}

	private pruneDirCache(dir: string, present: ReadonlySet<string>): void {
		const prefix = dir.endsWith(sep) ? dir : `${dir}${sep}`;
		for (const key of this.fileCache.keys()) {
			if (key.startsWith(prefix) && !present.has(key)) this.fileCache.delete(key);
		}
		for (const key of this.metadataCache.keys()) {
			if (key.startsWith(prefix) && !present.has(key)) this.metadataCache.delete(key);
		}
	}
}

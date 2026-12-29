import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { UiContentBlock, UiMessage } from "../../../shared/protocol.js";
import { cleanImportedUserText, ImportedMessages, argumentsText } from "../messages.js";
import { summarize, toMillis } from "../jsonl.js";
import type { ImportSessionMeta, ImportSource } from "../../../shared/conversation-import-types.js";

const SUPPORTED_PI_SCHEMA = 3;

export function piSessionsDir(): string {
	const override = process.env.PI_CODING_AGENT_SESSION_DIR?.trim();
	return override || join(homedir(), ".pi", "agent", "sessions");
}

interface PiRecord {
	type?: string;
	id?: string;
	parentId?: string | null;
	timestamp?: string | number;
	message?: { role?: string; content?: unknown; [key: string]: unknown };
	summary?: unknown;
	[key: string]: unknown;
}

export class UnsupportedPiSessionError extends Error {
	readonly code = "unsupported_pi_session";
	constructor(readonly reason: string) {
		super(`Unsupported pi session: ${reason}`);
		this.name = "UnsupportedPiSessionError";
	}
}

function parsePiSession(text: string): { sessionId: string; cwd?: string; records: PiRecord[] } {
	const records: PiRecord[] = [];
	for (const line of text.split(/\r?\n/)) {
		if (!line.trim()) continue;
		try {
			const record = JSON.parse(line) as PiRecord;
			if (record && typeof record === "object") records.push(record);
		} catch {

		}
	}
	const header = records.find((record) => record.type === "session");
	if (!header) throw new UnsupportedPiSessionError("missing session header");
	if (Number(header.version) !== SUPPORTED_PI_SCHEMA) {
		throw new UnsupportedPiSessionError(`schema v${String(header.version ?? "none")}`);
	}
	return {
		sessionId: String(header.id ?? ""),
		cwd: typeof header.cwd === "string" ? header.cwd : undefined,
		records,
	};
}

function textBlocks(content: unknown): string[] {
	if (typeof content === "string") return [content];
	if (!Array.isArray(content)) return [];
	return content.flatMap((block) => {
		if (!block || typeof block !== "object") return [];
		const item = block as Record<string, unknown>;
		return item.type === "text" && typeof item.text === "string" ? [item.text] : [];
	});
}

const LIST_HEAD_BYTES = 64 * 1024;

async function readHead(file: string, limit = LIST_HEAD_BYTES): Promise<string> {
	const handle = await open(file, "r");
	try {
		const buffer = Buffer.alloc(limit);
		const { bytesRead } = await handle.read(buffer, 0, limit, 0);
		const text = buffer.subarray(0, bytesRead).toString("utf8");
		if (bytesRead < limit) return text;
		const lastNewline = text.lastIndexOf("\n");
		return lastNewline > 0 ? text.slice(0, lastNewline) : text;
	} finally {
		await handle.close();
	}
}

async function listPiFiles(): Promise<string[]> {
	const root = piSessionsDir();
	const files: string[] = [];
	let buckets: string[] = [];
	try {
		buckets = await readdir(root);
	} catch {
		return files;
	}
	for (const bucket of buckets) {
		let names: string[] = [];
		try {
			names = await readdir(join(root, bucket));
		} catch {
			continue;
		}
		for (const name of names) {
			if (!name.endsWith(".jsonl")) continue;
			files.push(join(root, bucket, name));
		}
	}
	return files.sort((a, b) => b.localeCompare(a));
}

function idFromFileName(file: string): string {
	const base = file.split(/[\\/]/).pop() ?? "";
	return base.replace(/\.jsonl$/, "").replace(/^[^_]*_/, "");
}

export const piImportSource: ImportSource = {
	engine: "pi",

	available(): boolean {
		return true;
	},

	async list(limit: number): Promise<ImportSessionMeta[]> {
		const out: ImportSessionMeta[] = [];
		let attempts = 0;

		for (const file of await listPiFiles()) {
			if (out.length >= limit || attempts >= limit * 8) break;
			attempts += 1;
			let text = "";
			try {
				text = await readHead(file);
			} catch {
				continue;
			}
			let parsed: ReturnType<typeof parsePiSession>;
			try {
				parsed = parsePiSession(text);
			} catch {

				continue;
			}

			if (!parsed.cwd) continue;
			let firstUserText = "";
			let createdAt = 0;
			for (const record of parsed.records) {
				if (record.type !== "message" || record.message?.role !== "user") continue;
				if (!createdAt) createdAt = toMillis(record.timestamp) || toMillis(record.message.timestamp);
				const cleaned = cleanImportedUserText(textBlocks(record.message.content).join("\n")).trim();
				if (cleaned) {
					firstUserText = cleaned;
					break;
				}
			}
			if (!firstUserText) continue;
			const mtime = await stat(file)
				.then((info) => info.mtimeMs)
				.catch(() => 0);
			out.push({
				engine: "pi",
				externalId: parsed.sessionId || idFromFileName(file),
				title: summarize(firstUserText, 80),
				cwd: parsed.cwd,
				createdAt: createdAt || mtime,
				updatedAt: mtime,
				preview: summarize(firstUserText),
				sourcePath: file,
			});
		}
		return out;
	},

	async read(meta: ImportSessionMeta): Promise<UiMessage[]> {
		const parsed = parsePiSession(await readFile(meta.sourcePath, "utf8"));
		const messages = new ImportedMessages(`imp-pi-${meta.externalId}`);
		for (const record of parsed.records) {
			if (record.type !== "message" || !record.message) continue;
			const message = record.message;
			const timestamp = toMillis(record.timestamp) || toMillis(message.timestamp);
			const role = String(message.role ?? "");
			if (role === "user") {

				messages.userText(textBlocks(message.content), timestamp);
				continue;
			}
			if (role === "assistant") {
				const content: UiContentBlock[] = [];
				for (const raw of Array.isArray(message.content) ? message.content : []) {
					if (!raw || typeof raw !== "object") continue;
					const block = raw as Record<string, unknown>;
					if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
						content.push({ type: "text", text: block.text.trim() });
					} else if (block.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim()) {
						content.push({ type: "thinking", thinking: block.thinking.trim() });
					} else if (block.type === "tool_call") {
						content.push({
							type: "toolCall",
							id: String(block.callId ?? block.id ?? ""),
							name: String(block.name ?? "tool"),
							argumentsText: argumentsText(block.args ?? block.arguments),
						});
					}
				}
				if (content.length > 0) messages.push("assistant", content, timestamp);
				continue;
			}
			if (role === "toolResult" || role === "tool_result") {
				messages.toolResult(
					String(message.toolCallId ?? ""),
					textBlocks(message.content).join("\n"),
					message.isError === true,
					timestamp,
				);
			}
		}
		return messages.toArray();
	},
};

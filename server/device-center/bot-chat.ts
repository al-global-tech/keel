import { closeSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildBotMemoryInjection, botMemoryRoot, createBotMemory } from "./bot-memory.js";
import { registerBotExecution, type BotExecutionCapability } from "./bot-execution.js";
import type { LocalBot } from "./bots.js";
import { messageSearchText } from "../session-search.js";

export const BOT_CHAT_ENTRY = "webui/bot-chat";

export interface BotChatBinding {
	botId: string;

	revision?: number;
}

export const BOT_EXECUTION_ENTRY = "device-bot-execution";

export interface BotExecutionAnchor {
	botId: string;
	revision?: number;
}

interface SessionEntryLike {
	type?: string;
	customType?: string;
	data?: unknown;
}

function readAnchor(
	entries: readonly SessionEntryLike[] | undefined,
	customType: string,
): BotExecutionAnchor | undefined {
	for (let index = (entries?.length ?? 0) - 1; index >= 0; index--) {
		const entry = entries![index];
		if (entry?.type !== "custom" || entry.customType !== customType) continue;
		const data = entry.data as { botId?: unknown; revision?: unknown } | undefined;
		if (typeof data?.botId === "string" && data.botId)
			return { botId: data.botId, ...(typeof data.revision === "number" ? { revision: data.revision } : {}) };
	}
	return undefined;
}

export function readBotChatBinding(entries: readonly SessionEntryLike[] | undefined): BotChatBinding | undefined {
	return readAnchor(entries, BOT_CHAT_ENTRY);
}

export function readBotExecutionAnchor(
	entries: readonly SessionEntryLike[] | undefined,
): BotExecutionAnchor | undefined {
	return readAnchor(entries, BOT_EXECUTION_ENTRY);
}

export type BotBindingDecision =
	| { action: "accept" }

	| { action: "rebind" }

	| { action: "degrade" }

	| { action: "reject"; reason: "orphan" | "owner" | "revision" };

export function decideTranscriptBotBinding(input: {
	execution?: BotExecutionAnchor;
	chat?: BotChatBinding;
	current?: { id: string; revision: number };
}): BotBindingDecision {
	const { execution, chat, current } = input;
	if (!execution) return { action: "accept" };

	if (!current) return chat?.botId === execution.botId ? { action: "degrade" } : { action: "reject", reason: "orphan" };
	if (execution.botId !== current.id) return { action: "reject", reason: "owner" };
	if (execution.revision === current.revision) return { action: "accept" };

	if (chat?.botId === current.id) return { action: "rebind" };
	return { action: "reject", reason: "revision" };
}

export interface BotChatHost {

	resolve(botId: string): LocalBot | undefined | Promise<LocalBot | undefined>;

	dataDir?: string;

	isBusy?(botId: string): boolean;

	acquireLease?(botId: string): Promise<{ release(): void }>;
}

let host: BotChatHost | undefined;

export function setBotChatHost(next: BotChatHost | undefined): void {
	host = next;
}

export function botChatAvailable(): boolean {
	return Boolean(host);
}

export async function acquireBotChatLease(botId: string): Promise<{ release(): void }> {
	if (!host?.acquireLease) return { release: () => {} };
	return host.acquireLease(botId);
}

export function botChatBusy(botId: string): boolean {
	if (!botId || !host?.isBusy) return false;
	try {
		return host.isBusy(botId) === true;
	} catch {
		return false;
	}
}

export async function resolveBotChatBot(botId: string): Promise<LocalBot | undefined> {
	if (!host || !botId) return undefined;
	try {
		const bot = await host.resolve(botId);
		return bot && bot.enabled ? bot : undefined;
	} catch {
		return undefined;
	}
}

export function botChatSessionDir(agentDir: string, botId: string): string {
	return join(agentDir, "bot-sessions", botId);
}

const BOT_CHAT_HEAD_BYTES = 8192;

function sameCwd(a: unknown, b: string): boolean {
	if (typeof a !== "string" || !a) return false;
	try {
		const left = resolve(a);
		const right = resolve(b);
		return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
	} catch {
		return false;
	}
}

export function readTranscriptBotIdentity(path: string): { id: string } | undefined {
	let fd: number | undefined;
	try {
		fd = openSync(path, "r");
		const buffer = Buffer.allocUnsafe(BOT_CHAT_HEAD_BYTES);
		const read = readSync(fd, buffer, 0, BOT_CHAT_HEAD_BYTES, 0);
		const head = buffer.subarray(0, read).toString("utf8");
		if (!head.includes(`"${BOT_CHAT_ENTRY}"`)) return undefined;
		const entries: SessionEntryLike[] = [];
		for (const line of head.split("\n")) {
			const trimmed = line.trim();
			if (!trimmed) continue;
			try {
				entries.push(JSON.parse(trimmed) as SessionEntryLike);
			} catch {}
		}
		const binding = readBotChatBinding(entries);
		if (!binding) return undefined;
		return { id: binding.botId };
	} catch {
		return undefined;
	} finally {
		if (fd !== undefined) {
			try {
				closeSync(fd);
			} catch {}
		}
	}
}

function isBotChatTranscriptOf(path: string, botId: string, expectedCwd?: string): boolean {
	let fd: number | undefined;
	try {
		fd = openSync(path, "r");
		const buffer = Buffer.allocUnsafe(BOT_CHAT_HEAD_BYTES);
		const read = readSync(fd, buffer, 0, BOT_CHAT_HEAD_BYTES, 0);
		const head = buffer.subarray(0, read).toString("utf8");
		if (!head.includes(`"${BOT_CHAT_ENTRY}"`)) return false;
		if (!head.includes(`"botId":"${botId}"`)) return false;
		if (!expectedCwd) return true;
		const header = head.split("\n")[0] ?? "";
		const match = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(header);
		if (!match) return false;
		let recorded = match[1];
		try {
			recorded = JSON.parse(`"${recorded}"`) as string;
		} catch {
			return false;
		}
		return sameCwd(recorded, expectedCwd);
	} catch {
		return false;
	} finally {
		if (fd !== undefined) {
			try {
				closeSync(fd);
			} catch {}
		}
	}
}

export function latestBotChatTranscript(agentDir: string, botId: string, expectedCwd?: string): string | undefined {
	const dir = botChatSessionDir(agentDir, botId);
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return undefined;
	}
	const candidates: Array<{ path: string; mtime: number }> = [];
	for (const name of names) {
		if (!name.endsWith(".jsonl")) continue;
		const path = join(dir, name);
		try {
			candidates.push({ path, mtime: statSync(path).mtimeMs });
		} catch {}
	}
	candidates.sort((a, b) => b.mtime - a.mtime);
	for (const candidate of candidates) {
		if (isBotChatTranscriptOf(candidate.path, botId, expectedCwd)) return candidate.path;
	}
	return undefined;
}

export interface BotChatTranscriptSummary {
	path: string;

	title?: string;
	updatedAt: number;
	bytes: number;
}

const TRANSCRIPT_TITLE_SCAN_BYTES = 64 * 1024;

function readFileHead(path: string, bytes: number): string {
	let fd: number | undefined;
	try {
		fd = openSync(path, "r");
		const buffer = Buffer.allocUnsafe(bytes);
		const read = readSync(fd, buffer, 0, bytes, 0);
		return buffer.subarray(0, read).toString("utf8");
	} catch {
		return "";
	} finally {
		if (fd !== undefined) {
			try {
				closeSync(fd);
			} catch {}
		}
	}
}

function firstUserTitle(head: string): string | undefined {
	for (const line of head.split(/\r?\n/)) {
		if (!line.trim()) continue;
		let entry: { type?: unknown; message?: { role?: unknown; content?: unknown } };
		try {
			entry = JSON.parse(line) as typeof entry;
		} catch {
			continue;
		}
		if (entry?.type !== "message" || entry.message?.role !== "user") continue;
		const text = messageSearchText(entry.message).replace(/\s+/g, " ").trim();
		if (text) return text.length > 80 ? `${text.slice(0, 79)}…` : text;
	}
	return undefined;
}

export function listBotChatTranscripts(agentDir: string, botId: string, limit = 30): BotChatTranscriptSummary[] {
	const dir = botChatSessionDir(agentDir, botId);
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return [];
	}
	const rows: { path: string; updatedAt: number; bytes: number }[] = [];
	for (const name of names) {
		if (!name.endsWith(".jsonl")) continue;
		const path = join(dir, name);
		try {
			const stat = statSync(path);
			rows.push({ path, updatedAt: stat.mtimeMs, bytes: stat.size });
		} catch {}
	}
	rows.sort((a, b) => b.updatedAt - a.updatedAt);
	const out: BotChatTranscriptSummary[] = [];
	for (const row of rows.slice(0, Math.max(0, limit))) {
		if (!isBotChatTranscriptOf(row.path, botId)) continue;
		const title = firstUserTitle(readFileHead(row.path, TRANSCRIPT_TITLE_SCAN_BYTES));
		out.push({ path: row.path, ...(title ? { title } : {}), updatedAt: row.updatedAt, bytes: row.bytes });
	}
	return out;
}

export interface BotChatConversationRef {
	id: string;
	botId?: string;
	isSubagent?: boolean;
	isEphemeral?: boolean;
	nativeCli?: unknown;
	transferring?: boolean;
	lastActiveAt?: number;
}

export function pickBotChatConversation<T extends BotChatConversationRef>(
	conversations: readonly T[],
	botId: string,
	activeId?: string,
): T | undefined {
	let best: T | undefined;
	for (const conv of conversations) {
		if (conv.botId !== botId) continue;
		if (conv.isSubagent || conv.isEphemeral || conv.nativeCli || conv.transferring) continue;
		if (conv.id === activeId) return conv;
		if (!best || (conv.lastActiveAt ?? 0) > (best.lastActiveAt ?? 0)) best = conv;
	}
	return best;
}

interface CachedBotChatCapability {
	capability: BotExecutionCapability;
	memoryRoot?: string;
	memoryBlock?: string;
}

const chatCapabilitiesByBotId = new Map<string, CachedBotChatCapability>();

async function computeMemoryBlock(bot: LocalBot, memoryRoot?: string): Promise<string | undefined> {
	if (!memoryRoot) return undefined;
	try {
		return (
			await buildBotMemoryInjection(createBotMemory({ root: memoryRoot }), {
				cwd: bot.cwd,

				searchable: bot.tools.includes("memory"),
			})
		)?.text;
	} catch {
		return undefined;
	}
}

export async function refreshBotChatMemory(botId: string): Promise<void> {
	const cached = chatCapabilitiesByBotId.get(botId);
	if (!cached) return;
	cached.memoryBlock = await computeMemoryBlock(cached.capability.bot, cached.memoryRoot);
}

export function getBotChatExecutionCapability(botId: string): BotExecutionCapability | undefined {
	return chatCapabilitiesByBotId.get(botId)?.capability;
}

export function getBotChatCapability(botId: string):
	| {
			readonly bot: Readonly<LocalBot>;
			readonly instructions: string;
			readonly memoryBlock?: string;
	  }
	| undefined {
	const cached = chatCapabilitiesByBotId.get(botId);
	let latest: LocalBot | undefined;
	try {
		const resolved = host?.resolve(botId);
		if (resolved && typeof (resolved as Promise<unknown>).then !== "function") {
			const candidate = resolved as LocalBot;
			if (candidate.enabled) latest = candidate;
		}
	} catch {}
	const bot = latest ?? cached?.capability.bot;
	if (!bot) return undefined;
	return {
		bot,
		instructions: cached?.capability.instructions ?? "",
		memoryBlock: cached?.memoryBlock,
	};
}

export async function createBotChatCapability(botId: string): Promise<
	| {
			bot: LocalBot;
			capability: BotExecutionCapability;
	  }
	| undefined
> {
	const bot = await resolveBotChatBot(botId);
	if (!bot) return undefined;
	const memoryRoot = host?.dataDir ? botMemoryRoot(host.dataDir, bot.id) : undefined;
	const memoryBlock = await computeMemoryBlock(bot, memoryRoot);
	const binding = registerBotExecution(bot, undefined, {

		primary: false,
		chat: true,
		executionCwd: bot.cwd,
		executionMode: "chat",
		memoryRoot,
		memoryBlock,
	});
	chatCapabilitiesByBotId.get(bot.id)?.capability.revoke();
	chatCapabilitiesByBotId.set(bot.id, {
		capability: binding.capability,
		memoryRoot,
		memoryBlock,
	});
	return { bot, capability: binding.capability };
}

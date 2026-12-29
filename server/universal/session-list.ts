import type {
	ElsewhereRunning,
	EngineId,
	ServerMessage,
	SessionSearchResult,
	UiTextBlock,
} from "../../shared/protocol.js";
import { normalizePathKey } from "../client-state.js";
import { SESSION_LIST_MIN } from "../core/runtime/domains/history/limit.js";
import { lastUserMessageAt } from "../core/runtime/domains/history/edited-at.js";
import { historyRowsPage, type HistoryRowSource, type HistoryRowsPage } from "./history-rows.js";
import { emitUniversalShadowSessionRows } from "./session-rows.js";
import { subagentParentIsUniversal, type UniversalConversation } from "./universal-types.js";

export interface SessionListHost {
	cwd(): string;
	conversations(): Map<string, UniversalConversation>;
	listConversations(cwd: string): UniversalConversation[];
	listSubagentConversationsAcrossProjects?: () => UniversalConversation[];
	isStreaming(conv: UniversalConversation): boolean;

	isPending?(conv: UniversalConversation): boolean;
	activeConversationId(): string;
	engineActive(): boolean;
	questions(): Array<{ conversationId: string; id: string; questions: Array<{ question?: string }> }>;
	lang(): string;
	sessionCwdById(): Map<string, string>;
	sessionListLimits(): Map<string, number>;
	notifyPluginConversationChanged(activeId: string): void;
	refreshUiBridge(): void;
	notice(level: "info" | "warning" | "error", text: string, textEn: string): void;
	send(message: ServerMessage): void;
	elsewhere(): ElsewhereRunning[];
	isDefaultTitle(title?: string): boolean;
}

function hasHistoryRow(host: SessionListHost, c: UniversalConversation): boolean {
	return (
		(!c.isSubagent || !c.isEphemeral) && (c.messages.length > 0 || Boolean(c.pinned) || !host.isDefaultTitle(c.title))
	);
}

export function sessionConversations(host: SessionListHost, targetCwd: string): UniversalConversation[] {
	const targetKey = normalizePathKey(targetCwd);
	const memoryConvs = Array.from(host.conversations().values()).filter(
		(c) => normalizePathKey(c.cwd ?? host.cwd()) === targetKey,
	);
	const diskConvs = host.listConversations(targetCwd);
	const convMap = new Map<string, UniversalConversation>();
	for (const c of diskConvs) {
		convMap.set(c.id, c);
	}
	for (const c of memoryConvs) {
		convMap.set(c.id, c);
	}

	return Array.from(convMap.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function emitUniversalConversations(host: SessionListHost): UniversalConversation[] {
	const allList = sessionConversations(host, host.cwd());

	try {
		const have = new Set(allList.map((c) => c.id));
		for (const extra of host.listSubagentConversationsAcrossProjects?.() ?? []) {
			if (have.has(extra.id)) continue;
			if (!extra.isSubagent || !extra.subagentParentId) continue;

			if (subagentParentIsUniversal(extra)) continue;
			allList.push(extra);
			have.add(extra.id);
		}
	} catch {}
	host.notifyPluginConversationChanged(host.activeConversationId());

	host.refreshUiBridge();
	return allList;
}

export function refreshUniversalSessions(host: SessionListHost, engine: EngineId): void {
	emitUniversalConversations(host);

	emitUniversalSessionRowsForProject(host, engine, host.cwd());
}

export function emitUniversalSessionState(host: SessionListHost, engine: EngineId): UniversalConversation[] {
	const projects = new Map<string, string>();
	const addProject = (cwd?: string) => {
		if (!cwd) return;
		const key = normalizePathKey(cwd);
		if (!projects.has(key)) projects.set(key, cwd);
	};
	addProject(host.cwd());
	for (const conv of host.conversations().values()) addProject(conv.cwd ?? host.cwd());
	for (const item of host.elsewhere()) addProject(item.cwd);
	const allList = emitUniversalConversations(host);
	for (const project of projects.values()) emitUniversalSessionRowsForProject(host, engine, project);
	return allList;
}

export function emitUniversalSessionRowsForProject(host: SessionListHost, engine: EngineId, targetCwd: string): void {
	const frame = historyRowsFor(host, targetCwd, sessionConversations(host, targetCwd));
	emitUniversalShadowSessionRows(host, engine, { project: targetCwd, hasMore: frame.hasMore });
}

export function setUniversalSessionListLimit(host: SessionListHost, cwd: string, limit?: number): number {
	const key = normalizePathKey(cwd);
	if (typeof limit === "number" && Number.isFinite(limit))
		host.sessionListLimits().set(key, Math.max(SESSION_LIST_MIN, Math.min(5000, Math.floor(limit))));
	return host.sessionListLimits().get(key) ?? SESSION_LIST_MIN;
}

export async function pushUniversalSessionsForCwd(
	host: SessionListHost,
	targetCwd: string,
	engine: EngineId,
): Promise<void> {
	try {
		emitUniversalSessionRowsForProject(host, engine, targetCwd);
	} catch {
		host.notice(
			"error",
			"无法读取项目历史会话，请检查目录权限后重试。",
			"Could not read project sessions. Check directory permissions and retry.",
		);
	}
}

function historyRowsFor(host: SessionListHost, targetCwd: string, allList: UniversalConversation[]): HistoryRowsPage {
	for (const c of allList) host.sessionCwdById().set(c.id, targetCwd);
	const sources: HistoryRowSource[] = allList
		.filter((c) => hasHistoryRow(host, c))
		.map((c) => {
			const firstText = c.messages.find((m) => m.role === "user")?.content.find((b) => b.type === "text");
			const firstMsg =
				firstText && "text" in firstText && typeof (firstText as UiTextBlock).text === "string"
					? (firstText as UiTextBlock).text
					: c.title;

			const editedAt = lastUserMessageAt(c.messages);
			return {
				id: c.id,
				title: c.title,
				updatedAt: c.updatedAt,
				...(editedAt ? { editedAt } : {}),
				pinned: c.pinned,
				firstMessage: firstMsg,
				messageCount: c.messages.length,
				displayName: resolveUniversalSessionDisplayName(host, c, firstMsg),
			};
		});
	return historyRowsPage(sources, targetCwd, setUniversalSessionListLimit(host, targetCwd));
}

export function resolveUniversalSessionDisplayName(
	host: SessionListHost,
	conv: UniversalConversation,
	firstMsg: string,
): string {
	if (conv.title && !host.isDefaultTitle(conv.title)) {
		return conv.title;
	}
	if (firstMsg && !host.isDefaultTitle(firstMsg)) {
		const t = firstMsg.trim().replace(/\s+/g, " ");
		return t.length > 30 ? `${t.slice(0, 30)}…` : t;
	}
	return conv.title || (host.lang() === "zh" ? "新对话" : "New chat");
}

export async function searchUniversalSessions(host: SessionListHost, query: string, reqId: number): Promise<void> {
	const q = query.trim().toLowerCase();
	if (!q) {
		host.send({ type: "session_search_results", reqId, query, ok: true, results: [] });
		return;
	}
	try {
		const memoryConvs = Array.from(host.conversations().values());
		const diskConvs = host.listConversations(host.cwd());
		const convMap = new Map<string, UniversalConversation>();
		for (const c of diskConvs) {
			convMap.set(c.id, c);
		}
		for (const c of memoryConvs) {
			convMap.set(c.id, c);
		}

		const results: SessionSearchResult[] = [];
		for (const conv of convMap.values()) {
			const titleMatches = conv.title.toLowerCase().includes(q);
			const anchors: { role: string; timestamp: number }[] = [];
			let anyMessageMatches = false;

			for (const m of conv.messages) {
				let msgText = "";
				for (const b of m.content) {
					if (b.type === "text" && typeof (b as UiTextBlock).text === "string") {
						msgText += (b as UiTextBlock).text + "\n";
					}
				}
				if (msgText.toLowerCase().includes(q)) {
					anyMessageMatches = true;
					anchors.push({
						role: m.role,
						timestamp: m.timestamp ?? conv.updatedAt,
					});
				}
			}

			if (titleMatches || anyMessageMatches) {
				const firstUser = conv.messages.find((m) => m.role === "user");
				const firstText = firstUser?.content.find((b) => b.type === "text");
				const firstMsg =
					firstText && "text" in firstText && typeof (firstText as UiTextBlock).text === "string"
						? (firstText as UiTextBlock).text
						: conv.title;

				results.push({
					path: conv.id,
					sessionId: conv.id,
					name: conv.title,
					displayName: resolveUniversalSessionDisplayName(host, conv, firstMsg),
					firstMessage: firstMsg,
					messageCount: conv.messages.length,
					modified: conv.updatedAt,
					source: "web",
					anchors: anchors.slice(0, 10),
				});
			}
		}
		results.sort((a, b) => b.modified - a.modified);
		const payload: ServerMessage = {
			type: "session_search_results",
			reqId,
			query,
			ok: true,
			results: results.slice(0, 50),
		};
		(payload as Record<string, unknown>).hits = payload.results;
		host.send(payload);
	} catch {
		host.send({ type: "session_search_results", reqId, query, ok: false, results: [] });
	}
}

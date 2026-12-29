import type { EngineId } from "./protocol.js";
import type { NativeCliConfig, NativeCliConversation } from "./protocol-native-cli.js";

export interface SessionKey {
	engine: EngineId;
	id: string;
}

export interface SessionActivity {
	streaming?: boolean;

	pending?: boolean;

	question?: string;

	questionId?: string;
	unread?: boolean;

	elsewhere?: string;

	elsewhereOffline?: boolean;
}

export interface SessionLineage {
	parent?: SessionKey;
	depth: number;
	childCount: number;
}

export interface SessionBadges {
	channel?: string;

	nativeCli?: NativeCliConfig;

	nativeCliLive?: NativeCliConversation;
	readOnly?: boolean;

	agentPreset?: string;

	error?: string;

	botId?: string;
	botName?: string;

	subagentVerdict?: "pass" | "partial" | "unverified" | "blocked";
	forkFrom?: SessionKey;
	handoffFrom?: SessionKey;
}

export interface SessionRow {
	key: SessionKey;

	project: string;
	title: string;
	displayName: string;
	firstMessage: string;
	messageCount: number;

	modified: number;

	editedAt?: number;
	pinned: boolean;

	address?: string;

	persisted: boolean;

	ephemeral?: boolean;

	resident: boolean;
	activity: SessionActivity;
	lineage?: SessionLineage;
	badges?: SessionBadges;
}

export type SessionCommandOp =
	"close" | "delete" | "rename" | "pin" | "unpin" | "persist" | "detach" | "dismiss_finished";

export type SessionCommand = {
	type: "session_command";
	key: SessionKey;
	op: SessionCommandOp;

	name?: string;

	pinned?: boolean;

	requestId?: string;
};

export type OpenSessionCommand = {
	type: "open_session_command";
	key: SessionKey;

	mode?: "auto" | "shared" | "takeover";
	readOnly?: boolean;

	requestId: string;

	anchor?: { messageId?: string; timestamp?: number };

	hint?: { owner?: string; address?: string; conversationId?: string };
};

export type SessionCommandErrorCode =
	"session_not_found" | "engine_unsupported" | "forbidden_channel" | "workspace_unavailable" | "busy" | "error";

export type SessionCommandResult = {
	type: "session_command_result";
	requestId: string;
	ok: boolean;
	key: SessionKey;

	mode?: "local" | "shared" | "takeover";
	code?: SessionCommandErrorCode;
	error?: string;
};

export type ViewChangedFrame = {
	type: "view_changed";
	activeKey?: SessionKey;
	shared?: { owner: string; key: SessionKey; readOnly: boolean };
	rev?: number;
};

export function sessionKeyOf(engine: EngineId, id: string): SessionKey {
	return { engine, id: id.trim() };
}

export function sessionKeyId(key: SessionKey): string {
	return `${key.engine}:${key.id.trim().toLowerCase()}`;
}

export function sameSessionKey(a: SessionKey | undefined, b: SessionKey | undefined): boolean {
	return Boolean(a && b && a.engine === b.engine && a.id.trim().toLowerCase() === b.id.trim().toLowerCase());
}

export function isDefaultConversationTitle(title?: string): boolean {
	const t = (title ?? "").trim();
	return !t || t === "新对话" || t === "New chat" || t === "New Chat" || t === "对话" || t === "Chat";
}

export function isBlankSessionRow(row: Pick<SessionRow, "title" | "messageCount" | "persisted">): boolean {
	const t = row.title.trim();
	const defaultTitle = !t || t === "新对话" || t === "New chat" || t === "New Chat" || t === "对话" || t === "Chat";
	return defaultTitle && row.messageCount === 0 && !row.persisted;
}

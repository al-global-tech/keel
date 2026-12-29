import type { MessageKey } from "../../../i18n/catalog";
import type { ServerMessage } from "../../../types";
import { sameSessionKey, type SessionKey } from "../../../../../shared/session";

export type NavKind = "cwd" | "session" | "new_chat" | "conversation" | "open_session";

export interface NavBaseline {
	conversationId?: string;
	sessionId?: string;
	sessionFile?: string;
	cwd?: string;
}

export interface NavSpec {
	kind: NavKind;

	target: string;
	baseline: NavBaseline;

	retry?: () => void;

	requestId?: string;

	targetKey?: SessionKey;
}

export interface NavCatalogEntry {

	start: { progress: number; textKey: MessageKey };

	deadlineMs: number;

	landed(spec: NavSpec, msg: ServerMessage): boolean;

	mine(spec: NavSpec, msg: ServerMessage): boolean;
}

export function normalizeNavTarget(value: string | undefined): string {
	return (value ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function sameIdentity(target: string, candidate: string | undefined): boolean {
	if (!target || !candidate) return false;
	return target === candidate || candidate.includes(target) || target.includes(candidate);
}

function frameConversationId(msg: ServerMessage): string | undefined {
	switch (msg.type) {
		case "snapshot":
			return msg.state.conversationId;
		case "new_chat_result":
			return msg.conversationId;
		default:
			return undefined;
	}
}

export const NAV_CATALOG: Record<NavKind, NavCatalogEntry> = {
	open_session: {
		start: { progress: 14, textKey: "transitionStreamingSession" },
		deadlineMs: 30_000,
		landed(spec, msg) {
			if (msg.type !== "snapshot") return false;

			if (spec.targetKey && sameSessionKey(spec.targetKey, msg.state.sessionKey)) return true;

			const sharedId = msg.state.sharedConversation?.conversationId;
			if (sharedId && spec.targetKey && !msg.state.sessionKey) {
				return spec.targetKey.id.trim().toLowerCase() === sharedId.trim().toLowerCase();
			}
			return false;
		},
		mine(spec, msg) {
			if (msg.type === "session_command_result") {
				return Boolean(spec.requestId && msg.requestId === spec.requestId);
			}
			if (msg.type === "transition_progress" && msg.target) {
				return Boolean(spec.requestId && msg.target === spec.requestId);
			}
			return msg.type === "snapshot" && Boolean(spec.targetKey && sameSessionKey(spec.targetKey, msg.state.sessionKey));
		},
	},
	cwd: {
		start: { progress: 14, textKey: "transitionSwitchWorkspace" },
		deadlineMs: 20_000,

		landed: () => false,
		mine: (spec, msg) =>
			msg.type === "transition_progress" &&
			msg.kind === "cwd" &&
			normalizeNavTarget(msg.target) === normalizeNavTarget(spec.target),
	},
	session: {
		start: { progress: 14, textKey: "transitionStreamingSession" },
		deadlineMs: 20_000,
		landed: (spec, msg) => {
			const target = normalizeNavTarget(spec.target);
			if (!target) return false;
			if (msg.type === "snapshot") {
				return (
					sameIdentity(target, normalizeNavTarget(msg.state.sessionId)) ||
					sameIdentity(target, normalizeNavTarget(msg.state.sessionFile)) ||
					sameIdentity(target, normalizeNavTarget(msg.state.conversationId))
				);
			}

			if (msg.type !== "view_changed") return false;
			return (
				sameIdentity(target, normalizeNavTarget(msg.activeKey?.id)) ||
				sameIdentity(target, normalizeNavTarget(msg.shared?.key.id))
			);
		},
		mine: (spec, msg) =>
			msg.type === "transition_progress" &&
			msg.kind === "session" &&
			sameIdentity(normalizeNavTarget(spec.target), normalizeNavTarget(msg.target)),
	},
	conversation: {
		start: { progress: 35, textKey: "transitionSwitchConversation" },
		deadlineMs: 20_000,
		landed: (spec, msg) => {
			const target = normalizeNavTarget(spec.target);
			return Boolean(target) && normalizeNavTarget(frameConversationId(msg)) === target;
		},
		mine: (spec, msg) =>
			msg.type === "transition_progress" &&
			msg.kind === "conversation" &&
			normalizeNavTarget(msg.target) === normalizeNavTarget(spec.target),
	},
	new_chat: {
		start: { progress: 22, textKey: "transitionNewChat" },
		deadlineMs: 20_000,

		landed: (spec, msg) => {
			const id = normalizeNavTarget(frameConversationId(msg));
			if (!id) return false;
			return id !== normalizeNavTarget(spec.baseline.conversationId);
		},

		mine: (_spec, msg) => msg.type === "transition_progress" && msg.kind === "new_chat",
	},
};

export function terminalPhaseOf(msg: ServerMessage): "done" | "error" | null {
	if (msg.type !== "transition_progress") return null;
	if (msg.phase === "done") return "done";
	if (msg.phase === "error") return "error";
	return null;
}

import type { ClientMessage } from "./types";

export type PendingCwd = { path: string; at: number } | null;

const STALE_MS = 15_000;

export function normalizeCwdPath(p?: string | null): string {
	return (p ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function noteSent(pending: PendingCwd, msg: ClientMessage, now = Date.now()): PendingCwd {
	if (msg.type === "set_cwd" && msg.path) return { path: msg.path, at: now };
	return pending;
}

export function attachIntentCwd(
	msg: ClientMessage,
	pending: PendingCwd,
	currentCwd: string | undefined,
	now = Date.now(),
): ClientMessage {
	if (msg.type !== "new_chat" || msg.cwd || !pending) return msg;
	if (now - pending.at > STALE_MS) return msg;
	if (normalizeCwdPath(pending.path) === normalizeCwdPath(currentCwd)) return msg;
	return { ...msg, cwd: pending.path };
}

export function settleIntent(
	pending: PendingCwd,
	event:
		{ kind: "snapshot"; cwd?: string } | { kind: "transition"; transitionKind: string; phase: string; target?: string },
): PendingCwd {
	if (!pending) return pending;
	if (event.kind === "snapshot") {
		return normalizeCwdPath(event.cwd) === normalizeCwdPath(pending.path) ? null : pending;
	}
	if (event.transitionKind !== "cwd") return pending;
	if (event.phase !== "done" && event.phase !== "error") return pending;
	return normalizeCwdPath(event.target) === normalizeCwdPath(pending.path) ? null : pending;
}

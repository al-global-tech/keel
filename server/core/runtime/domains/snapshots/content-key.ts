import type { ServerMessage, UiMessage, UiState } from "../../../../../shared/protocol.js";

export interface SnapshotFrameContent {
	key: string;
	ids: readonly string[];
}

export function snapshotFrameContent(
	message: ServerMessage,
	baselineIds: readonly string[] = [],
): SnapshotFrameContent | undefined {
	if (message.type === "snapshot") {
		const state: UiState | undefined = message.state;
		if (!state || typeof state !== "object") return undefined;
		const messages: readonly UiMessage[] = Array.isArray(state.messages) ? state.messages : [];
		const ids = messages.map(idOf);
		return { key: buildKey(state, ids), ids };
	}
	if (message.type === "snapshot_delta") {
		const state = message.state;
		if (!state || typeof state !== "object") return undefined;
		const appended: readonly UiMessage[] = Array.isArray(message.appended) ? message.appended : [];
		const ids = [...baselineIds, ...appended.map(idOf)];
		return { key: buildKey(state, ids), ids };
	}
	return undefined;
}

export function snapshotFrameKey(message: ServerMessage, baselineIds: readonly string[] = []): string | undefined {
	return snapshotFrameContent(message, baselineIds)?.key;
}

export function snapshotContentKey(state: object): string {
	const { messages: _messages, rev: _rev, version: _version, ...light } = state as Record<string, unknown>;
	return JSON.stringify(light);
}

export function sameIdSequence(a: readonly string[], b: readonly string[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
	return true;
}

function idOf(message: UiMessage | undefined): string {
	return typeof message?.id === "string" ? message.id : "";
}

function buildKey(state: object, ids: readonly string[]): string {
	return `${snapshotContentKey(state)}\u0000${ids.join("\u0001")}`;
}

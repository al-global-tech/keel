import type { ServerMessage } from "../../../shared/protocol.js";
import type { DispatchSession } from "../../core/runtime/engine-service.js";

export const SNAPSHOT_BACKPRESSURE_FACTOR = 3;
export const SNAPSHOT_BACKPRESSURE_MIN_BYTES = 262_144;

export const SNAPSHOT_RETRY_MS = 250;

export const TOOL_DELTA_BACKPRESSURE_BYTES = 1_048_576;

export const ATTACH_SLOW_NOTICE_MS = 8_000;

const serializedCache = new WeakMap<ServerMessage, string>();

export function serializeShared(msg: ServerMessage): string {
	const hit = serializedCache.get(msg);
	if (hit !== undefined) return hit;
	const text = JSON.stringify(msg);
	serializedCache.set(msg, text);
	return text;
}

export function respondState(
	cs: DispatchSession,
	send: (msg: ServerMessage) => void | boolean,
	options: { since?: number; force?: boolean } = {},
): void {
	if (cs.respondWithSnapshot) cs.respondWithSnapshot(send, options);
	else cs.flushSnapshot(true);
}

import type { ServerMessage, UiState } from "../../shared/protocol.js";
import type { SnapshotProduct } from "../snapshot-channel.js";
import { buildSnapshotProduct, SnapshotSinkSet } from "../snapshot-sinks.js";

export const SNAPSHOT_INTERVAL_MS = 60;

export interface SnapshotEmitterHost {

	currentState: (conversationId?: string) => UiState;

	activeConversationId?: () => string;

	send: (msg: ServerMessage) => void;

	sinks: () => Iterable<(msg: ServerMessage) => void>;

	isDisposed: () => boolean;

	onFlushed?: () => void;
}

export function snapshotProductOf(state: UiState): SnapshotProduct {
	const { messages, ...light } = state;
	return buildSnapshotProduct(light, messages);
}

export class SnapshotEmitter {

	private readonly snapshots: SnapshotSinkSet;

	private pendingFullFrame = false;

	private timer: NodeJS.Timeout | null = null;

	constructor(private readonly host: SnapshotEmitterHost) {
		this.snapshots = new SnapshotSinkSet(() => host.sinks());
	}

	get snapshotTimer(): NodeJS.Timeout | null {
		return this.timer;
	}

	set snapshotTimer(timer: NodeJS.Timeout | null) {
		this.timer = timer;
	}

	flushCacheSnapshot(state: UiState): void {
		if (this.host.isDisposed()) return;
		this.pushSnapshot(state, false, true);
		this.host.onFlushed?.();
	}

	flushConversationSnapshot(conversationId: string): void {
		this.flushSnapshot(false, conversationId, conversationId !== this.host.activeConversationId?.());
	}

	flushSnapshot(forceFull = false, conversationId?: string, cacheOnly = false): void {
		if (this.host.isDisposed()) return;
		this.pushSnapshot(this.host.currentState(conversationId), forceFull, cacheOnly);
		this.host.onFlushed?.();
	}

	respondWithSnapshot(send: (msg: ServerMessage) => void, options: { since?: number; force?: boolean } = {}): void {
		if (this.host.isDisposed()) return;
		const state = this.host.currentState();

		const force = options.force ?? options.since === undefined;
		if (this.snapshots.pushTo(send, snapshotProductOf(state), { ...options, force }) === null)
			this.pushSnapshot(state, force);
	}

	pushSnapshot(state: UiState, forceFull: boolean, cacheOnly = false): void {
		this.snapshots.push(snapshotProductOf(state), { force: forceFull, cacheOnly });
	}

	scheduleThrottledSnapshot(forceFull = false): void {
		this.pendingFullFrame ||= forceFull;
		if (this.timer) return;
		this.timer = setTimeout(() => {
			this.timer = null;
			const force = this.pendingFullFrame;
			this.pendingFullFrame = false;
			this.flushSnapshot(force);
		}, SNAPSHOT_INTERVAL_MS);
	}

	dispose(): void {
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = null;
		}
	}
}

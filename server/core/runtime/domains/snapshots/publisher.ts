import type { ServerMessage, UiState } from "../../../../../shared/protocol.js";
import type { TransportPort, ClockPort } from "../../contracts/ports.js";
import type { SnapshotDeliveryOptions, SnapshotProduct } from "../../contracts/snapshot-view.js";
import type { ConversationId } from "../../contracts/ids.js";
import { buildSnapshotProduct, fullSnapshotFrame } from "./channel.js";
import { SNAPSHOT_INTERVAL_MS } from "./snapshot-plan.js";

export interface SnapshotProductFrame {
	conversationId: ConversationId;
	rev: number;
}

export interface SnapshotProductBuilder {
	product(frame: SnapshotProductFrame): SnapshotProduct;
}

export interface SnapshotPublisherOptions {
	transport: TransportPort;
	clock: ClockPort;
	build: SnapshotProductBuilder;

	frameMs?: number;
}

export interface SnapshotEmitOptions {

	forceFull?: boolean;

	since?: number;

	sink?: SnapshotDeliveryOptions["sink"];

	cacheOnly?: boolean;
}

export interface SnapshotPublishResult {
	rev: number;
}

export class SnapshotPublisher {
	private readonly transport: TransportPort;
	private readonly clock: ClockPort;
	private readonly build: SnapshotProductBuilder;
	private readonly frameMs: number;
	private targetId: ConversationId = "";

	private revSeq = 0;
	private lastRev = 0;
	private cancelTimer: (() => void) | null = null;
	private disposed = false;

	private switchPending = false;

	constructor(options: SnapshotPublisherOptions) {
		this.transport = options.transport;
		this.clock = options.clock;
		this.build = options.build;
		this.frameMs = options.frameMs ?? SNAPSHOT_INTERVAL_MS;
	}

	get rev(): number {
		return this.lastRev;
	}

	get conversationId(): ConversationId {
		return this.targetId;
	}

	get isDisposed(): boolean {
		return this.disposed;
	}

	switchConversation(id: ConversationId): void {

		if (id !== this.targetId) {
			this.revSeq += 1;
			this.targetId = id;
			this.switchPending = true;
		}
	}

	request(): boolean {
		if (this.disposed || this.transport.isClosed()) return false;

		if (this.switchPending) {
			this.flush({ forceFull: true });
			return true;
		}
		if (this.cancelTimer) return false;
		this.cancelTimer = this.clock.after(this.frameMs, () => {
			this.cancelTimer = null;
			this.emit({});
		});
		return true;
	}

	flush(options: SnapshotEmitOptions = {}): SnapshotPublishResult | null {
		this.cancelPending();
		return this.emit(options);
	}

	publishState(
		state: UiState,
		options: Pick<SnapshotEmitOptions, "forceFull" | "cacheOnly"> = {},
	): SnapshotPublishResult | null {
		if (this.disposed || this.transport.isClosed()) return null;
		const rev = ++this.revSeq;
		this.lastRev = rev;
		const { messages, ...light } = state;
		const product = buildSnapshotProduct({ ...light, rev }, messages);
		const delivery: SnapshotDeliveryOptions = {
			...(options.forceFull === true ? { force: true } : {}),
			...(options.cacheOnly === true ? { cacheOnly: true } : {}),
		};
		if (this.transport.publishSnapshot) this.transport.publishSnapshot(product, delivery);
		else this.transport.send(fullSnapshotFrame(product, options.cacheOnly));
		return { rev };
	}

	forceFull(): SnapshotPublishResult | null {
		return this.flush({ forceFull: true });
	}

	dispose(): void {
		this.cancelPending();
		this.disposed = true;
		this.targetId = "";
		this.lastRev = 0;
		this.revSeq = 0;
		this.switchPending = false;
	}

	private emit(options: SnapshotEmitOptions): SnapshotPublishResult | null {
		if (this.disposed || this.transport.isClosed()) return null;
		const rev = ++this.revSeq;
		this.lastRev = rev;

		const product = this.build.product({ conversationId: this.targetId, rev });

		const switched = Boolean(product.conversationId && product.conversationId !== this.targetId);
		if (switched) this.targetId = product.conversationId;
		const forceFull = options.forceFull === true || this.switchPending || switched;
		this.switchPending = false;
		const delivery: SnapshotDeliveryOptions = {
			...(forceFull ? { force: true } : {}),
			...(options.since !== undefined ? { since: options.since } : {}),
			...(options.sink !== undefined ? { sink: options.sink } : {}),
			...(options.cacheOnly === true ? { cacheOnly: true } : {}),
		};
		if (this.transport.publishSnapshot) this.transport.publishSnapshot(product, delivery);

		else this.transport.send(fullSnapshotFrame(product, options.cacheOnly));
		return { rev };
	}

	private cancelPending(): void {
		if (!this.cancelTimer) return;
		const cancel = this.cancelTimer;
		this.cancelTimer = null;
		cancel();
	}
}

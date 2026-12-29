import type { ServerMessage } from "../../../../shared/protocol.js";
import type { SnapshotDeliveryOptions, SnapshotProduct } from "./snapshot-view.js";

export interface TransportPort {
	send(msg: ServerMessage): void;
	isClosed(): boolean;

	publishSnapshot?(product: SnapshotProduct, options?: SnapshotDeliveryOptions): void;
}

export interface ClockPort {
	now(): number;
	after(ms: number, fn: () => void): () => void;
}

export interface StatePort {
	read(key: string): unknown;
	write(key: string, value: unknown): void;
}

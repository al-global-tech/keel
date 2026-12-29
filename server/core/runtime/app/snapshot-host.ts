import type { ServerMessage } from "../../../../shared/protocol.js";
import type { SnapshotDeliveryOptions } from "../contracts/snapshot-view.js";
import { SnapshotSinkSet, type SnapshotProduct } from "../domains/snapshots/index.js";

export type FrameSender = (msg: ServerMessage) => void | boolean;

export class SnapshotHost {
	private readonly sets = new Map<string, SnapshotSinkSet>();

	constructor(

		private readonly socketsOf: (clientId: string) => Iterable<FrameSender>,

		private readonly forwardShared: (
			clientId: string,
			product: SnapshotProduct,
			options: { force?: boolean },
		) => void = () => {},
	) {}

	publish = (clientId: string, product: SnapshotProduct, options: SnapshotDeliveryOptions = {}): void => {
		const sinks = this.setFor(clientId);
		if (options.sink !== undefined && sinks.pushTo(options.sink, product, options) !== null) return;
		sinks.push(product, { force: options.force, cacheOnly: options.cacheOnly });
		this.forwardShared(clientId, product, { force: options.force });
	};

	forget(clientId: string): void {
		this.sets.delete(clientId);
	}

	private setFor(clientId: string): SnapshotSinkSet {
		let set = this.sets.get(clientId);
		if (!set) {
			set = new SnapshotSinkSet(() => this.socketsOf(clientId));
			this.sets.set(clientId, set);
		}
		return set;
	}
}

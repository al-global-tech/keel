import type { ServerMessage } from "../../../../../shared/protocol.js";
import type {
	SnapshotDeliveryOptions,
	SnapshotLight,
	SnapshotProduct,
	SnapshotSinkHandle,
} from "../../contracts/snapshot-view.js";
import { sameIdSequence, snapshotContentKey } from "./content-key.js";
import { planSnapshot } from "./snapshot-plan.js";

export { sameIdSequence, snapshotContentKey };
export type { SnapshotLight, SnapshotProduct };

export type SnapshotDeliver = (message: ServerMessage) => boolean | void;

export type SnapshotFrameKind = "skipped" | "delta" | "full" | "dropped";

interface SnapshotBaseline {
	conversationId: string;
	rev: number;
	contentKey: string;
	ids: readonly string[];
}

export function fullSnapshotFrame(product: SnapshotProduct, cacheOnly = false): ServerMessage {
	return {
		type: "snapshot",
		state: { ...product.light, messages: product.messages },
		...(cacheOnly ? { cacheOnly: true } : {}),
	};
}

function isPrefix(shorter: readonly string[], longer: readonly string[]): boolean {
	if (shorter.length > longer.length) return false;
	for (let i = 0; i < shorter.length; i++) if (shorter[i] !== longer[i]) return false;
	return true;
}

export class SnapshotChannel {
	private baseline: SnapshotBaseline | null = null;

	get current(): { conversationId: string; rev: number } | null {
		return this.baseline ? { conversationId: this.baseline.conversationId, rev: this.baseline.rev } : null;
	}

	push(product: SnapshotProduct, deliver: SnapshotDeliver, options: SnapshotDeliveryOptions = {}): SnapshotFrameKind {
		const prev = this.baseline;

		if (options.cacheOnly && (!prev || prev.conversationId !== product.conversationId)) {
			const outcome = deliver(fullSnapshotFrame(product, true));
			return outcome === false ? "dropped" : "full";
		}
		const sameConversation = Boolean(prev && prev.conversationId === product.conversationId);
		const unchanged = Boolean(
			prev && sameConversation && prev.contentKey === product.contentKey && sameIdSequence(prev.ids, product.ids),
		);
		const sinceUsable = Boolean(
			prev &&
			sameConversation &&
			(options.since === undefined || options.since === prev.rev) &&
			isPrefix(prev.ids, product.ids),
		);

		const plan = planSnapshot({
			lastRev: prev?.rev ?? 0,
			rev: product.rev,
			changed: !unchanged,
			sameConversation,
			forceFull: options.force === true || !sinceUsable,
		});
		if (plan.kind === "skip") return "skipped";

		const message: ServerMessage =
			plan.kind === "full"
				? fullSnapshotFrame(product, options.cacheOnly)
				: {
						type: "snapshot_delta",
						conversationId: product.conversationId,
						rev: product.rev,
						baseRev: (prev as SnapshotBaseline).rev,
						appended: product.messages.slice((prev as SnapshotBaseline).ids.length),
						state: product.light,
						...(options.cacheOnly ? { cacheOnly: true } : {}),
					};

		const outcome = deliver(message);
		if (outcome === false) return "dropped";
		this.baseline = {
			conversationId: product.conversationId,
			rev: product.rev,
			contentKey: product.contentKey,
			ids: product.ids,
		};
		return plan.kind;
	}

	reset(): void {
		this.baseline = null;
	}
}

export type SnapshotSink = (message: ServerMessage) => void | boolean;

export function buildSnapshotProduct(light: SnapshotLight, messages: SnapshotProduct["messages"]): SnapshotProduct {
	return {
		conversationId: light.conversationId,
		rev: light.rev,
		contentKey: snapshotContentKey(light),
		light,
		messages,
		ids: messages.map((message) => message.id),
	};
}

export class SnapshotSinkSet {
	private readonly channels = new WeakMap<SnapshotSink, SnapshotChannel>();

	constructor(private readonly sinks: () => Iterable<SnapshotSink>) {}

	push(product: SnapshotProduct, options: { force?: boolean; cacheOnly?: boolean } = {}): void {

		// eslint-disable-next-line unicorn/no-useless-spread -- snapshot: handlers may unsubscribe mid-emit
		for (const sink of [...this.sinks()]) {
			this.channelFor(sink).push(product, (message) => deliverTo(sink, message), options);
		}
	}

	pushTo(
		sink: SnapshotSinkHandle,
		product: SnapshotProduct,
		options: SnapshotDeliveryOptions = {},
	): SnapshotFrameKind | null {
		const channel = this.channels.get(sink as SnapshotSink);
		if (!channel) return null;
		return channel.push(product, (message) => deliverTo(sink as SnapshotSink, message), options);
	}

	private channelFor(sink: SnapshotSink): SnapshotChannel {
		let channel = this.channels.get(sink);
		if (!channel) {
			channel = new SnapshotChannel();
			this.channels.set(sink, channel);
		}
		return channel;
	}
}

function deliverTo(sink: SnapshotSink, message: ServerMessage): boolean {
	try {
		return sink(message) !== false;
	} catch {
		return false;
	}
}

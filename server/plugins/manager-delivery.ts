import { DeliveryQueue } from "../plugin-delivery.js";
import { PluginInbox } from "../plugin-inbox.js";
import { PluginLedgerStore } from "../plugin-ledger.js";

export interface PluginDeliveryEntry {
	ledger: PluginLedgerStore;
	inbox: PluginInbox;
	delivery: DeliveryQueue;
}

export interface PluginDeliveryHost {
	readonly dataDir: string;
	readonly ledgers: Map<string, PluginDeliveryEntry>;
	readonly inboxes: Map<string, PluginInbox>;
}
export function ledgerFor(host: PluginDeliveryHost, pluginId: string): PluginDeliveryEntry {
	const id = String(pluginId ?? "plugin").replace(/[^A-Za-z0-9_-]/g, "") || "plugin";
	const existing = host.ledgers.get(id);
	if (existing) return existing;
	const ledger = new PluginLedgerStore({ dataDir: host.dataDir, pluginId: id });
	const inbox = new PluginInbox({ dataDir: host.dataDir, pluginId: id, ledger });
	const delivery = new DeliveryQueue({ ledger });

	delivery.start();
	const entry = { ledger, inbox, delivery };
	host.ledgers.set(id, entry);
	host.inboxes.set(id, inbox);
	return entry;
}
export function inboxFor(host: PluginDeliveryHost, pluginId: string): PluginInbox {
	return ledgerFor(host, pluginId).inbox;
}
export function deliveryFor(host: PluginDeliveryHost, pluginId: string): DeliveryQueue {
	return ledgerFor(host, pluginId).delivery;
}

export function deliveryStats(host: PluginDeliveryHost): {
	plugins: Record<string, { queued: number; due: number; dead: number; done: number; inboxDead: number }>;
	totalQueued: number;
	totalDead: number;
} {
	const plugins: Record<string, { queued: number; due: number; dead: number; done: number; inboxDead: number }> = {};
	let totalQueued = 0;
	let totalDead = 0;
	for (const [id, entry] of host.ledgers) {
		const out = entry.delivery.stats();
		const inboxDead = entry.inbox.dead().length;
		plugins[id] = { ...out, inboxDead };
		totalQueued += out.queued;
		totalDead += out.dead + inboxDead;
	}
	return { plugins, totalQueued, totalDead };
}

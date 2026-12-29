import type { EngineId } from "../../shared/protocol.js";
import { sessionKeyOf } from "../../shared/session.js";
import {
	pickIdleEvictions,
	RESIDENT_IDLE_MS,
	RESIDENT_MAX,
	RESIDENT_SWEEP_MS,
	type ResidentSnapshot,
} from "../residency.js";
import type { BaseAgentDriver } from "./driver-base.js";
import type { UniversalConversation } from "./universal-types.js";

export interface ResidentEvictionHost {
	readonly disposed: boolean;
	readonly engine: EngineId;
	readonly activeConvId: string;
	readonly conversations: Map<string, UniversalConversation>;
	readonly conversationDrivers: Map<string, BaseAgentDriver>;
	readonly driver: BaseAgentDriver;
	readonly questionCreatedAt: Map<string, number>;
	isTurnActive(convId: string): boolean;
	releaseUiBridge(convId: string): void;
	emitConversations(): unknown;
	flushSnapshot(forceFull?: boolean): void;
	refreshSessions(): Promise<void>;
}

export interface ResidentEvictionOptions {
	maxResident?: number;
	idleMs?: number;
	sweepMs?: number;
	now?: () => number;
}

function delegateTargetsOf(host: ResidentEvictionHost): Set<string> {
	const out = new Set<string>();
	for (const conv of host.conversations.values()) {
		if (conv.delegateConvId) out.add(conv.delegateConvId);
	}
	return out;
}

export function residentSnapshots(host: ResidentEvictionHost): ResidentSnapshot[] {
	const delegateTargets = delegateTargetsOf(host);
	const snapshots: ResidentSnapshot[] = [];
	for (const conv of host.conversations.values()) {
		const guards =
			conv.id === host.activeConvId ||
			host.isTurnActive(conv.id) ||
			conv.pinned === true ||
			conv.isEphemeral === true ||
			conv.subagentReadOnly === true ||
			host.questionCreatedAt.has(conv.id) ||
			delegateTargets.has(conv.id);
		snapshots.push({
			key: sessionKeyOf(host.engine, conv.id),
			lastActiveAt: conv.updatedAt ?? conv.createdAt ?? 0,
			protected: guards,
		});
	}
	return snapshots;
}

export async function sweepUniversalResidents(
	host: ResidentEvictionHost,
	options: ResidentEvictionOptions = {},
): Promise<string[]> {
	if (host.disposed) return [];
	const victims = pickIdleEvictions(
		residentSnapshots(host),
		options.maxResident ?? RESIDENT_MAX,
		options.idleMs ?? RESIDENT_IDLE_MS,
		options.now?.() ?? Date.now(),
	);
	const evicted: string[] = [];
	for (const key of victims) {
		const conv = host.conversations.get(key.id);
		if (!conv || conv.id === host.activeConvId) continue;
		const driver = host.conversationDrivers.get(conv.id);
		if (driver && driver !== host.driver) {
			try {
				void driver.dispose();
			} catch {}
		}
		host.conversationDrivers.delete(conv.id);
		host.conversations.delete(conv.id);
		host.releaseUiBridge(conv.id);
		evicted.push(conv.id);
	}
	if (evicted.length > 0) {
		host.emitConversations();
		host.flushSnapshot();
		void host.refreshSessions();
	}
	return evicted;
}

export function startUniversalResidentSweep(
	host: ResidentEvictionHost,
	options: ResidentEvictionOptions = {},
): () => void {
	const timer = setInterval(() => {
		if (host.disposed) {
			clearInterval(timer);
			return;
		}
		void sweepUniversalResidents(host, options).catch(() => {});
	}, options.sweepMs ?? RESIDENT_SWEEP_MS);
	timer.unref?.();
	return () => clearInterval(timer);
}

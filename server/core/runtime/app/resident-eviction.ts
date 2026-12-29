import type { Conversation, ConversationRegistry } from "../kernel/conversation/index.js";
import type { DisplaceRetainFacts } from "../domains/sessions/retain.js";
import {
	pickIdleEvictions,
	RESIDENT_IDLE_MS,
	RESIDENT_MAX,
	RESIDENT_SWEEP_MS,
	type ResidentSnapshot,
} from "../../../residency.js";
import { sessionKeyOf } from "../../../../shared/session.js";
import type { EngineId } from "../../../../shared/protocol.js";

const PI_ENGINE: EngineId = "pi";

export interface PiResidentEvictionHost {
	isDisposed(): boolean;
	readonly registry: ConversationRegistry<Conversation>;

	isTurnInFlight(id: string): boolean;

	isPinned(id: string): boolean;
	hasQuestionOf?(id: string): boolean;
	hasNativeCli?(id: string): boolean;

	hasExternalSubagentChild?(id: string): boolean;

	isDelegateTarget?(conversation: Conversation): boolean;

	retainEvidence?(conversation: Conversation): Partial<DisplaceRetainFacts>;

	dismiss(id: string): Promise<void>;
}

export interface ResidentEvictionOptions {
	maxResident?: number;
	idleMs?: number;
	sweepMs?: number;
	now?: () => number;
}

function evidenceOf(host: PiResidentEvictionHost, conv: Conversation): Partial<DisplaceRetainFacts> {
	try {
		return host.retainEvidence?.(conv) ?? {};
	} catch {

		return {};
	}
}

function hasLiveEvidence(evidence: Partial<DisplaceRetainFacts>): boolean {
	return (
		evidence.hasActiveSubagentRun === true ||
		evidence.hasPendingWake === true ||
		evidence.hasRunningBackgroundTask === true ||
		evidence.reviewing === true ||
		evidence.wizardRunning === true ||
		evidence.promptInFlight === true ||
		evidence.streaming === true ||
		(evidence.openTerminals ?? 0) > 0
	);
}

function isProtected(host: PiResidentEvictionHost, conv: Conversation, liveChildParents: ReadonlySet<string>): boolean {
	if (host.registry.activeId() === conv.id) return true;
	if (conv.phase === "running" || conv.phase === "retiring") return true;
	if (conv.compaction !== null) return true;
	if (conv.queues.total() > 0) return true;
	if (host.isTurnInFlight(conv.id)) return true;
	if (host.isPinned(conv.id)) return true;
	if (conv.meta.ephemeral === true || conv.meta.readOnly === true) return true;
	if (conv.meta.kind === "subagent") return true;
	if (host.hasQuestionOf?.(conv.id) === true) return true;
	if (host.hasNativeCli?.(conv.id) === true) return true;
	if (liveChildParents.has(conv.id)) return true;
	if (host.hasExternalSubagentChild?.(conv.id) === true) return true;
	if (host.isDelegateTarget?.(conv) === true) return true;
	return hasLiveEvidence(evidenceOf(host, conv));
}

export function piResidentSnapshots(host: PiResidentEvictionHost): ResidentSnapshot[] {
	const conversations = host.registry.list();
	const liveChildParents = new Set<string>();
	for (const conv of conversations) {
		const parentId = conv.meta.parentId;
		if (parentId && conv.phase !== "retired" && host.registry.has(parentId)) liveChildParents.add(parentId);
	}
	return conversations.map((conv) => ({
		key: sessionKeyOf(PI_ENGINE, conv.id),

		lastActiveAt: conv.meta.lastActiveAt ?? conv.meta.createdAt ?? 0,
		protected: isProtected(host, conv, liveChildParents),
	}));
}

export async function sweepPiResidents(
	host: PiResidentEvictionHost,
	options: ResidentEvictionOptions = {},
): Promise<string[]> {
	if (host.isDisposed()) return [];
	const victims = pickIdleEvictions(
		piResidentSnapshots(host),
		options.maxResident ?? RESIDENT_MAX,
		options.idleMs ?? RESIDENT_IDLE_MS,
		options.now?.() ?? Date.now(),
	);
	const evicted: string[] = [];
	for (const key of victims) {
		if (host.isDisposed()) break;
		const conv = host.registry.get(key.id);
		if (!conv || conv.phase === "retired") continue;
		if (host.registry.activeId() === key.id) continue;
		try {
			await host.dismiss(key.id);
			evicted.push(conv.id);
		} catch {

		}
	}
	return evicted;
}

export function startPiResidentSweep(host: PiResidentEvictionHost, options: ResidentEvictionOptions = {}): () => void {
	const timer = setInterval(() => {
		if (host.isDisposed()) {
			clearInterval(timer);
			return;
		}
		void sweepPiResidents(host, options).catch(() => {});
	}, options.sweepMs ?? RESIDENT_SWEEP_MS);
	timer.unref?.();
	return () => clearInterval(timer);
}

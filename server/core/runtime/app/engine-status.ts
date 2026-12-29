import type { EngineService } from "../engine-service.js";
import type { UiServiceInfo } from "../../../../shared/protocol.js";
import type { ClientRuntime } from "./client-runtime.js";

export interface EngineStatusInput {
	version: string;
	cwd: string;

	quiesce: { quiesced: boolean; quiescedSince?: number };
	connectedClients: number;
	runtimes: ReadonlyMap<string, ClientRuntime>;

	service: UiServiceInfo | null;
}

export function activeConversationsOf(runtimes: ReadonlyMap<string, ClientRuntime>): number {
	let total = 0;
	for (const runtime of runtimes.values()) total += runtime.streamingCount();
	return total;
}

export function pendingMessagesOf(runtimes: ReadonlyMap<string, ClientRuntime>): number {
	let total = 0;
	for (const runtime of runtimes.values()) total += runtime.pendingCount();
	return total;
}

export function serviceStatusOf(input: EngineStatusInput): ReturnType<EngineService["serviceStatus"]> {
	return {
		pid: process.pid,
		version: input.version,
		cwd: input.cwd,
		...input.quiesce,
		connectedClients: input.connectedClients,
		activeConversations: activeConversationsOf(input.runtimes),
		pendingMessages: pendingMessagesOf(input.runtimes),
		service: input.service,
	};
}

export function registeredProviderIdsOf(runtimes: ReadonlyMap<string, ClientRuntime>): string[] {
	const ids = new Set<string>();
	for (const runtime of runtimes.values()) {
		for (const conv of runtime.registry.list()) {
			const mr = (
				runtime.sessions?.get(conv.id)?.session as
					{ modelRuntime?: { getProviders?: () => { id: string }[] } } | undefined
			)?.modelRuntime;
			if (!mr?.getProviders) continue;
			try {
				for (const p of mr.getProviders()) {
					if (p?.id) ids.add(p.id);
				}
			} catch {}
		}
	}
	return [...ids];
}

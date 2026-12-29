import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { EngineId, ServerMessage } from "../../../shared/protocol.js";
import type { ClientStateStore } from "../../client-state.js";
import type { EngineHolder } from "../../engine-owner-route.js";
import type { EngineService } from "../../engine-service.js";
import { discoverDiskSkills } from "../../skill-discovery.js";
import type { SkillCatalogEntry } from "../../skill-tool.js";
import { WebUIContext } from "../../webui-context.js";
import type { AcpEnginePool } from "../engine-pool/index.js";

export interface RuntimeAccessorsDeps {
	acpPool: AcpEnginePool;
	getPiServiceInstance: () => EngineService | null;
	sharedStateStore: ClientStateStore;
}

export function createRuntimeAccessors(deps: RuntimeAccessorsDeps): {
	coreWebUis: Map<string, WebUIContext>;
	coreWebUiOf: (
		clientId: string,
		send?: (msg: ServerMessage) => void,
		context?: { activeConversationId: () => string | null },
	) => WebUIContext;
	engineHolders: () => EngineHolder[];
	activeEngines: () => EngineService[];
	allParallelProjectPeers: (
		cwd: string,
		excludeConvId?: string,
		excludeClientId?: string,
		skipService?: EngineService | null,
	) => Array<{ title: string; isSubagent?: boolean; sameClient?: boolean }>;
	skillCatalogFor: (clientId: string, cwd: string) => SkillCatalogEntry[];
} {
	const { acpPool, getPiServiceInstance, sharedStateStore } = deps;

	const coreWebUis = new Map<string, WebUIContext>();
	function coreWebUiOf(
		clientId: string,
		send?: (msg: ServerMessage) => void,
		context?: { activeConversationId: () => string | null },
	): WebUIContext {
		const existing = coreWebUis.get(clientId);
		if (existing) return existing;
		const created = new WebUIContext((msg) => send?.(msg), {
			activeConversationId: context?.activeConversationId ?? (() => null),
		});
		coreWebUis.set(clientId, created);
		return created;
	}

	function engineHolders(): EngineHolder[] {
		const list: EngineHolder[] = [];
		const add = (engine: EngineId, service: EngineService | null): void => {
			if (service) list.push({ engine, service });
		};
		add("pi", getPiServiceInstance());
		for (const [engine, service] of acpPool.entries()) add(engine, service);
		return list;
	}

	function activeEngines(): EngineService[] {
		return engineHolders().map((h) => h.service);
	}

	function allParallelProjectPeers(
		cwd: string,
		excludeConvId?: string,
		excludeClientId?: string,
		skipService?: EngineService | null,
	): Array<{ title: string; isSubagent?: boolean; sameClient?: boolean }> {
		if (!cwd) return [];
		const out: Array<{ title: string; isSubagent?: boolean; sameClient?: boolean }> = [];
		for (const svc of activeEngines()) {
			if (skipService && svc === skipService) continue;
			const peers = svc.listParallelProjectPeers?.(cwd, excludeConvId, excludeClientId);
			if (peers?.length) out.push(...peers);
		}
		return out;
	}

	function skillCatalogFor(clientId: string, cwd: string): SkillCatalogEntry[] {
		const disabled = new Set(sharedStateStore.getSettingsSnapshot(clientId)?.disabledSkills ?? []);
		return discoverDiskSkills({ cwd, agentDir: getAgentDir() })
			.filter((s) => !s.disableModelInvocation && !disabled.has(s.name))
			.map((s) => ({
				name: s.name,
				description: s.description,
				filePath: s.filePath,
				...(s.source ? { source: s.source } : {}),
				...(s.scope ? { scope: s.scope } : {}),
			}));
	}

	return { coreWebUis, coreWebUiOf, engineHolders, activeEngines, allParallelProjectPeers, skillCatalogFor };
}

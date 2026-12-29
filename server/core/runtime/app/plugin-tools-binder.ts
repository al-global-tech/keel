import type { PluginToolSyncPort } from "../contracts/plugin.js";
import {
	enabledPluginAgentToolDefs,
	pluginAgentToolNames,
	type PluginAgentToolFilter,
} from "../adapters/tools/plugin-agent-tools.js";

export class PluginToolsBinder {
	private readonly applied = new Map<string, ReadonlySet<string>>();

	constructor(private readonly sync: () => PluginToolSyncPort | undefined) {}

	private key(clientId: string, conversationId: string): string {
		return `${clientId}\u0000${conversationId}`;
	}

	defsFor(clientId: string, conversationId: string, filter: PluginAgentToolFilter): unknown[] {
		const defs = enabledPluginAgentToolDefs(filter);
		this.applied.set(this.key(clientId, conversationId), pluginAgentToolNames(defs));
		return defs;
	}

	syncInto(clientId: string, conversationId: string, session: unknown, filter: PluginAgentToolFilter): boolean {
		const port = this.sync();
		if (!port) return false;
		const defs = enabledPluginAgentToolDefs(filter);
		const prev = this.applied.get(this.key(clientId, conversationId)) ?? new Set<string>();
		const next = port.syncIntoSession(session, defs, prev);

		if (!next) return false;
		this.applied.set(this.key(clientId, conversationId), next);
		return true;
	}

	forget(clientId: string, conversationId: string): void {
		this.applied.delete(this.key(clientId, conversationId));
	}

	appliedNames(clientId: string, conversationId: string): ReadonlySet<string> {
		return this.applied.get(this.key(clientId, conversationId)) ?? new Set<string>();
	}
}

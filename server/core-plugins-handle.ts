import type { McpServerInventory } from "./core/runtime/contracts/plugins.js";

export interface CorePluginsHandle {
	listMcpServers(cwd?: string): McpServerInventory;

	reloadSession(): Promise<void>;
}

const handles = new Set<CorePluginsHandle>();

export function publishCorePluginsHandle(next: CorePluginsHandle): CorePluginsHandle {
	handles.add(next);
	return next;
}

export function releaseCorePluginsHandle(owner: CorePluginsHandle): void {
	handles.delete(owner);
}

export function currentCorePluginsHandle(): CorePluginsHandle | undefined {
	let last: CorePluginsHandle | undefined;
	for (const handle of handles) last = handle;
	return last;
}

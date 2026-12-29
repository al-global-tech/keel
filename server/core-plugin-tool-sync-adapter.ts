import { syncPluginToolsIntoSession } from "./plugins.js";
import type { PluginToolSyncPort } from "./core/runtime/contracts/plugin.js";

export function createCorePluginToolSync(): PluginToolSyncPort {
	return {
		syncIntoSession: (session, defs, prevNames) =>
			syncPluginToolsIntoSession(
				session as Parameters<typeof syncPluginToolsIntoSession>[0],
				[...defs] as Parameters<typeof syncPluginToolsIntoSession>[1],
				prevNames,
			),
	};
}

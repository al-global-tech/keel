import type { TransportPort } from "../contracts/ports.js";
import { createModelRuntimeFactory } from "../adapters/models/index.js";
import { createModelPusher, type ModelPusher } from "../domains/models/index.js";
import type { SessionRegistry } from "./session-registry.js";
import type { ClientRuntime } from "./client-runtime.js";

export function createHostModelPusher(
	transport: TransportPort,
	agentDir: string,
	runtime: Pick<ClientRuntime, "registry">,
	sessions: SessionRegistry,
): ModelPusher {
	return createModelPusher({
		transport,
		agentDir,
		runtimeFactory: createModelRuntimeFactory(),
		sessionRuntime: () => {
			const active = runtime.registry.activeConv();
			const activeMr = (active ? sessions.get(active.id)?.session : undefined) as
				{ modelRuntime?: unknown } | undefined;
			if (activeMr?.modelRuntime) return activeMr.modelRuntime as never;
			for (const conv of runtime.registry.list()) {
				const mr = (sessions.get(conv.id)?.session as { modelRuntime?: unknown } | undefined)?.modelRuntime;
				if (mr) return mr as never;
			}
			return undefined;
		},
		enabledPatterns: () => {
			const conv = runtime.registry.activeConv();
			return (conv ? sessions.get(conv.id) : undefined)?.session.settingsManager?.getEnabledModels?.();
		},
	});
}

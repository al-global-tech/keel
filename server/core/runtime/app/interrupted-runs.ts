import type { InterruptedRunRecord, SettingsStorePort } from "../contracts/settings-store.js";
import type { ClientRuntime } from "./client-runtime.js";

export function interruptedRunsOf(runtime: ClientRuntime, at = Date.now()): InterruptedRunRecord[] {
	const out: InterruptedRunRecord[] = [];
	for (const conv of runtime.registry.list()) {
		if (conv.phase !== "running") continue;

		if (conv.meta.kind === "subagent") continue;
		out.push({
			title: conv.meta.title,
			cwd: conv.meta.cwd,
			at,
			...(conv.meta.sessionFile ? { sessionFile: conv.meta.sessionFile } : {}),
		});
	}
	return out;
}

export function saveInterruptedRuns(stateStore: SettingsStorePort, runtimes: ReadonlyMap<string, ClientRuntime>): void {
	const save = stateStore.saveInterrupted;
	if (!save) return;
	for (const [clientId, runtime] of runtimes) {
		const runs = interruptedRunsOf(runtime);
		if (runs.length === 0) continue;
		try {
			save.call(stateStore, clientId, runs);
		} catch {}
	}
}

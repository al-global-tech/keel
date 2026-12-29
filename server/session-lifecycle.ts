import type { DispatchSession } from "./engine-service.js";
import type { EngineId } from "../shared/protocol.js";
import type { SessionDirectory } from "./session-directory.js";

export interface LifecycleDeleteOptions {
	path: string;
	engine?: EngineId;
	force?: boolean;
	cs: DispatchSession;
	sessionDirectory?: SessionDirectory;
}

export async function deleteSessionWithLifecycle(opts: LifecycleDeleteOptions): Promise<void> {
	const { path, engine, force, cs, sessionDirectory } = opts;
	const running = sessionDirectory?.findRunningConversation(path, engine);
	if (force && running?.conv.isStreaming) {
		try {
			await cs.dismissConversation(running.conv.id, true, true);
		} catch {}
	}
	await cs.deleteSession(path);
}

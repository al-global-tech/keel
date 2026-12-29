import type { FrameSender } from "./core-engine.js";
import type { ClientRuntime } from "./client-runtime.js";
import { handleClientDetach } from "./engine-elsewhere.js";

export interface SocketLedger {

	sockets: Map<string, Set<FrameSender>>;

	senders: Map<string, FrameSender>;
	runtimes: Map<string, ClientRuntime>;

	connectFrames: Map<string, () => void>;
	offlineSince: Map<string, number>;
	offlineTimers: Map<string, ReturnType<typeof setTimeout>>;
	cleanupRuntime(clientId: string, runtime: ClientRuntime): void;
	notifyExternalRunning(clientId?: string): void;
}

export function bindSink(ledger: SocketLedger, clientId: string, send: FrameSender): void {
	const sockets = ledger.sockets.get(clientId);
	if (sockets) sockets.add(send);
	else ledger.sockets.set(clientId, new Set([send]));
	ledger.senders.set(clientId, send);
}

export function detachSink(ledger: SocketLedger, clientId: string, send: FrameSender): void {
	const sockets = ledger.sockets.get(clientId);
	if (sockets?.delete(send) && sockets.size > 0) {

		if (ledger.senders.get(clientId) === send) ledger.senders.set(clientId, [...sockets].at(-1)!);
		return;
	}
	ledger.sockets.delete(clientId);
	ledger.senders.delete(clientId);
	const runtime = ledger.runtimes.get(clientId);
	if (!runtime) {
		ledger.connectFrames.delete(clientId);
		return;
	}
	const shouldDispose = handleClientDetach(clientId, runtime, ledger.offlineSince, ledger.offlineTimers, () => {
		ledger.notifyExternalRunning(clientId);
	});
	if (shouldDispose) {
		ledger.cleanupRuntime(clientId, runtime);
	}
	ledger.notifyExternalRunning(clientId);
}

import { LocalEngine } from "@pi-mobile/native-local-engine";
import type { MobileConnection } from "./connection";

export async function ensureLocalEngineRunning(): Promise<MobileConnection> {
	const status = await LocalEngine.getStatus();
	if (status.phase === "notInstalled") await LocalEngine.install();
	const { endpoint } = await LocalEngine.start();
	return { serverUrl: endpoint.serverUrl, token: endpoint.token };
}

export async function resetLocalEngine(): Promise<void> {
	await LocalEngine.reset();
}

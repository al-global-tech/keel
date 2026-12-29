import { setTimeout as delay } from "node:timers/promises";

export const BOT_BUSY_WAIT_MS = 120_000;
export const BOT_BUSY_POLL_MS = 2_000;

export interface BusyWaitOptions {
	signal?: AbortSignal;
	waitMs?: number;
	pollMs?: number;

	now?: () => number;
}

function isBotBusy(error: unknown): boolean {
	return (error as { code?: string } | undefined)?.code === "BOT_BUSY";
}

export async function acquireWithBusyWait<T>(acquire: () => Promise<T>, options: BusyWaitOptions = {}): Promise<T> {
	const waitMs = options.waitMs ?? BOT_BUSY_WAIT_MS;
	const pollMs = options.pollMs ?? BOT_BUSY_POLL_MS;
	const now = options.now ?? Date.now;
	const deadline = now() + waitMs;
	for (;;) {
		try {
			return await acquire();
		} catch (error) {
			if (!isBotBusy(error) || now() >= deadline) throw error;
			await delay(pollMs, undefined, { signal: options.signal });
		}
	}
}

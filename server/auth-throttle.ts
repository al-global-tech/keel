export const AUTH_FAILURE_WINDOW_MS = 60_000;

export const AUTH_FAILURE_LIMIT = 8;

export const AUTH_FAILURE_MAX_TRACKED = 2048;

export const AUTH_FAILURE_UNKNOWN_KEY = "unknown";

interface AuthFailureWindow {
	startedAt: number;
	failures: number;
}

const windows = new Map<string, AuthFailureWindow>();

export function authFailureKey(remoteAddress: string | undefined): string {
	const raw = (remoteAddress ?? "").trim().toLowerCase();
	if (!raw) return AUTH_FAILURE_UNKNOWN_KEY;
	return raw.startsWith("::ffff:") ? raw.slice("::ffff:".length) : raw;
}

export function authBlocked(remoteAddress: string | undefined, now: number = Date.now()): boolean {
	const key = authFailureKey(remoteAddress);
	const window = windows.get(key);
	if (!window) return false;
	if (now - window.startedAt >= AUTH_FAILURE_WINDOW_MS) {
		windows.delete(key);
		return false;
	}
	return window.failures >= AUTH_FAILURE_LIMIT;
}

export function noteAuthFailure(remoteAddress: string | undefined, now: number = Date.now()): void {
	const key = authFailureKey(remoteAddress);
	const window = windows.get(key);
	if (!window || now - window.startedAt >= AUTH_FAILURE_WINDOW_MS) {
		prune(now, key);
		windows.set(key, { startedAt: now, failures: 1 });
		return;
	}
	window.failures += 1;
}

export function resetAuth(remoteAddress: string | undefined): void {
	windows.delete(authFailureKey(remoteAddress));
}

export function authThrottleTrackedAddresses(): number {
	return windows.size;
}

function prune(now: number, incomingKey: string): void {
	for (const [key, window] of windows) {
		if (now - window.startedAt >= AUTH_FAILURE_WINDOW_MS) windows.delete(key);
	}
	if (windows.size < AUTH_FAILURE_MAX_TRACKED) return;
	let oldestKey: string | undefined;
	let oldestAt = Number.POSITIVE_INFINITY;
	for (const [key, window] of windows) {
		if (key === incomingKey) continue;
		if (window.startedAt < oldestAt) {
			oldestAt = window.startedAt;
			oldestKey = key;
		}
	}
	if (oldestKey !== undefined) windows.delete(oldestKey);
}

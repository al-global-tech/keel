export const DEFAULT_BASH_TIMEOUT_SEC = 120;

export const MAX_BASH_TIMEOUT_SEC = 3600;

export function defaultBashTimeoutSec(): number {
	const raw = Number(process.env.KEEL_BASH_TIMEOUT_SEC);
	if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_BASH_TIMEOUT_SEC;
	return Math.min(Math.ceil(raw), MAX_BASH_TIMEOUT_SEC);
}

export function resolveBashTimeoutSec(requested?: number): number {
	if (typeof requested !== "number" || !Number.isFinite(requested) || requested <= 0) return defaultBashTimeoutSec();
	return Math.min(Math.ceil(requested), MAX_BASH_TIMEOUT_SEC);
}

export function withDefaultBashTimeout<T extends object>(params: T): T & { timeout: number } {
	const requested = (params as { timeout?: number } | undefined)?.timeout;
	const timeout = resolveBashTimeoutSec(requested);
	return (timeout === requested ? params : { ...params, timeout }) as T & { timeout: number };
}

export const MAX_BACKGROUND_TIMEOUT_SEC = 7 * 24 * 3600;

export function resolveBackgroundTimeoutSec(requested?: number): number {
	if (typeof requested !== "number" || !Number.isFinite(requested) || requested <= 0) return 0;
	return Math.min(Math.ceil(requested), MAX_BACKGROUND_TIMEOUT_SEC);
}

const RETRYABLE_PATTERNS: readonly RegExp[] = [
	/\b(408|409|429)\b/,
	/\b5\d{2}\b/,
	/overloaded/i,
	/rate[ -]?limit/i,
	/timed? ?out/i,
	/UND_ERR_[A-Z_]+/,
	/\b(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EAI_AGAIN)\b/,
	/fetch failed/i,
	/connection error/i,
	/socket hang up/i,

	/stream ended without a final message/i,
];

const NON_RETRYABLE_PATTERNS: readonly RegExp[] = [
	/\b(400|401|403|404|422)\b/,
	/model not found/i,
	/prompt is too long|context (?:length|window)|maximum context/i,
	/invalid api key|unauthorized|authentication/i,
];

export function isRetryableModelError(errorMessage: string | undefined): boolean {
	const text = (errorMessage ?? "").trim();
	if (!text) return false;
	if (NON_RETRYABLE_PATTERNS.some((re) => re.test(text))) return false;
	return RETRYABLE_PATTERNS.some((re) => re.test(text));
}

export interface ModelStepRetryInput {
	readonly stopReason?: string;
	readonly errorMessage?: string;

	readonly streamed: boolean;
	readonly overflow: boolean;
	readonly aborted: boolean;

	readonly retries: number;
	readonly maxRetries: number;
}

export function shouldRetryModelStep(input: ModelStepRetryInput): boolean {
	if (input.aborted || input.overflow) return false;
	if (input.stopReason !== "error") return false;
	if (input.streamed) return false;
	if (input.retries >= input.maxRetries) return false;
	return isRetryableModelError(input.errorMessage);
}

export function normalizeMaxRetries(value: unknown): number {
	const n = Math.floor(Number(value));
	if (!Number.isFinite(n)) return 0;
	return Math.min(100, Math.max(0, n));
}

export function modelRetryDelayMs(retryIndex: number, random: () => number = Math.random): number {
	const baseMs = Math.min(0.5 * 2 ** Math.max(0, retryIndex), 8) * 1000;
	return Math.round(baseMs * (1 - random() * 0.25));
}

export function retrySleep(ms: number, signal: AbortSignal): Promise<boolean> {
	if (signal.aborted) return Promise.resolve(false);
	return new Promise((resolve) => {
		const onAbort = () => {
			clearTimeout(timer);
			resolve(false);
		};
		const timer = setTimeout(
			() => {
				signal.removeEventListener("abort", onAbort);
				resolve(true);
			},
			Math.max(0, ms),
		);
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

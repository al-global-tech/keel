import { normalizePageCallTimeoutMs } from "../../browser-page-tool.js";

export { normalizePageCallTimeoutMs };

const PHONE_DEFAULT_TIMEOUT_MS = 20_000;
const PHONE_MIN_TIMEOUT_MS = 1_000;
const PHONE_MAX_TIMEOUT_MS = 60_000;

export function normalizePhoneBridgeTimeoutMs(v: unknown): number {
	const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : PHONE_DEFAULT_TIMEOUT_MS;
	return Math.min(PHONE_MAX_TIMEOUT_MS, Math.max(PHONE_MIN_TIMEOUT_MS, n));
}

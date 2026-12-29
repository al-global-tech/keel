import { isBotExecutionRegistered } from "./device-center/bot-execution.js";

export const MAX_CLIENT_ID_LEN = 128;

const CLIENT_ID_RE = /^[A-Za-z0-9:_-]+$/;

const INTERNAL_CLIENT_PREFIXES = ["scheduler:", "plugin:"] as const;

export function validateClientId(input: unknown): string | null {
	if (typeof input !== "string") return null;
	if (input.length < 1 || input.length > MAX_CLIENT_ID_LEN) return null;
	if (!CLIENT_ID_RE.test(input)) return null;
	if (INTERNAL_CLIENT_PREFIXES.some((prefix) => input.startsWith(prefix))) return null;
	if (input.startsWith("device-task-") && !isBotExecutionRegistered(input)) return null;
	return input;
}

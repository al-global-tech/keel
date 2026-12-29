import { normalizePathKey } from "../../projects-schema.js";

export const SESSION_LIST_MIN = 20;

export const SESSION_LIST_DEFAULT = SESSION_LIST_MIN;
export const SESSION_LIST_MAX = 5000;

export type SessionListLimits = Map<string, number>;

export function sessionListLimitOf(limits: SessionListLimits, cwd: string): number {
	return limits.get(normalizePathKey(cwd)) ?? SESSION_LIST_DEFAULT;
}

export function applySessionListLimit(limits: SessionListLimits, cwd: string, limit?: number): number {
	if (!(typeof limit === "number" && Number.isFinite(limit))) return sessionListLimitOf(limits, cwd);
	const clamped = Math.min(SESSION_LIST_MAX, Math.max(SESSION_LIST_MIN, Math.floor(limit)));
	limits.set(normalizePathKey(cwd), clamped);
	return clamped;
}

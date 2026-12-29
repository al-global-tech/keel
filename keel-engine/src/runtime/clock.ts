import { randomUUID } from "node:crypto";

export interface Clock {
	now(): number;
}

export interface IdFactory {
	next(): string;
}

export const systemClock: Clock = { now: () => Date.now() };

export const systemIds: IdFactory = { next: () => randomUUID() };

export function tickingClock(start = 1_700_000_000_000, step = 1): Clock {
	let current = start;
	return { now: () => (current += step) - step };
}

export function sequentialIds(prefix = "id"): IdFactory {
	let seq = 0;
	return { next: () => `${prefix}-${++seq}` };
}

import { useSyncExternalStore } from "react";
import {
	appendUsageSample,
	isContextOnlyChange,
	sameUsageSample,
	shouldRecordContextOnly,
	usageSampleOf,
	type UsageSample,
	type UsageStatsLike,
} from "./usage-series";

const STORAGE_KEY = "pi-web-ui:usage-history:v1";
const MAX_CONVERSATIONS = 8;
const PERSIST_DELAY_MS = 800;
const EMPTY: UsageSample[] = [];

const store = new Map<string, UsageSample[]>();
const listeners = new Set<() => void>();
let loaded = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function isSample(value: unknown): value is UsageSample {
	if (!value || typeof value !== "object") return false;
	const sample = value as Record<string, unknown>;
	return (
		typeof sample.t === "number" &&
		typeof sample.engine === "string" &&
		["cost", "input", "output", "cacheRead", "cacheWrite", "contextTokens"].every(
			(key) => typeof sample[key] === "number",
		)
	);
}

function load(): void {
	if (loaded) return;
	loaded = true;
	try {
		const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
		if (!raw) return;
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object") return;
		for (const [conversationId, value] of Object.entries(parsed as Record<string, unknown>)) {
			if (!conversationId || !Array.isArray(value)) continue;
			const samples = value.filter(isSample);
			if (samples.length > 0) store.set(conversationId, samples);
		}
	} catch {

	}
}

function prune(): void {
	if (store.size <= MAX_CONVERSATIONS) return;
	const ranked = [...store.entries()]
		.map(([conversationId, samples]) => ({ conversationId, t: samples[samples.length - 1]?.t ?? 0 }))
		.sort((a, b) => b.t - a.t);
	for (const { conversationId } of ranked.slice(MAX_CONVERSATIONS)) store.delete(conversationId);
}

function persist(): void {
	if (persistTimer !== null) return;
	persistTimer = setTimeout(() => {
		persistTimer = null;
		prune();
		try {
			globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(store)));
		} catch {

		}
	}, PERSIST_DELAY_MS);
}

function notify(): void {
	// eslint-disable-next-line unicorn/no-useless-spread -- snapshot: 订阅者可能在回调里退订，先取副本再遍历
	for (const listener of [...listeners]) {
		try {
			listener();
		} catch {

		}
	}
}

export function recordUsageSample(input: {
	conversationId: string;
	engine: string;

	stats: UsageStatsLike | null | undefined;
	now?: number;
}): void {
	const { conversationId, engine, stats } = input;
	if (!conversationId || !stats) return;
	load();
	const prev = store.get(conversationId) ?? EMPTY;
	const sample = usageSampleOf(engine, stats, input.now ?? Date.now());
	const last = prev[prev.length - 1];
	if (last) {
		if (sameUsageSample(last, sample)) return;

		if (isContextOnlyChange(last, sample) && !shouldRecordContextOnly(last, sample)) return;
	}
	store.set(conversationId, appendUsageSample(prev, sample));
	persist();
	notify();
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function readUsageSamples(conversationId: string): UsageSample[] {
	load();
	return store.get(conversationId) ?? EMPTY;
}

export function useUsageSamples(conversationId: string): UsageSample[] {
	return useSyncExternalStore(
		subscribe,
		() => readUsageSamples(conversationId),
		() => EMPTY,
	);
}

export function resetUsageHistory(): void {
	if (persistTimer !== null) {
		clearTimeout(persistTimer);
		persistTimer = null;
	}
	store.clear();
	loaded = false;
}

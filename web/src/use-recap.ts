import { useCallback, useEffect, useRef, useState } from "react";
import {
	canAutoAttempt,
	claimRecapLease,
	noteAutoAttempt,
	readRecapEntry,
	recapIsStale,
	RecapRequestError,
	requestRecap,
	writeRecapEntry,
	type RecapContext,
	type RecapEntry,
	type RecapErrorKind,
	type RecapSettings,
} from "./recap";

export type RecapPhase = "idle" | "loading" | "error";

export interface RecapView {
	entry: RecapEntry | null;
	phase: RecapPhase;
	error: RecapErrorKind | null;
	stale: boolean;
	refresh: () => void;
}

export function useRecap(context: RecapContext, settings: RecapSettings, isStreaming: boolean): RecapView {
	const key = context.conversationId;
	const [entry, setEntry] = useState<RecapEntry | null>(() => readRecapEntry(key));
	const [phase, setPhase] = useState<RecapPhase>("idle");
	const [error, setError] = useState<RecapErrorKind | null>(null);
	const [tick, setTick] = useState(0);
	const abortRef = useRef<AbortController | null>(null);
	const latest = useRef({ context, settings, isStreaming });
	latest.current = { context, settings, isStreaming };
	const enabled = settings.enabled && !!settings.model;

	const run = useCallback(async (manual: boolean) => {
		const { context: current, settings: config } = latest.current;
		const requestKey = current.conversationId;
		if (!requestKey || !config.enabled || !config.model || latest.current.isStreaming) return;
		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;
		if (!manual) noteAutoAttempt(requestKey);
		setPhase("loading");
		setError(null);
		try {
			const next = await requestRecap(current, config.model, controller.signal);
			if (controller.signal.aborted) return;

			if (latest.current.context.conversationId !== requestKey) return;
			writeRecapEntry(requestKey, next);
			setEntry(next);
			setPhase("idle");
		} catch (failure) {
			if (controller.signal.aborted) return;
			if (latest.current.context.conversationId !== requestKey) return;
			setPhase("error");
			setError(failure instanceof RecapRequestError ? failure.kind : "failed");
		} finally {
			if (abortRef.current === controller) abortRef.current = null;
		}
	}, []);

	useEffect(() => {
		abortRef.current?.abort();
		abortRef.current = null;
		setEntry(readRecapEntry(key));
		setPhase("idle");
		setError(null);
	}, [key]);

	useEffect(() => {
		if (!enabled) abortRef.current?.abort();
	}, [enabled]);

	useEffect(() => {
		if (typeof document === "undefined") return;
		const onVisibility = () => {
			if (document.visibilityState === "visible") setTick((value) => value + 1);
			else abortRef.current?.abort();
		};
		document.addEventListener("visibilitychange", onVisibility);
		return () => document.removeEventListener("visibilitychange", onVisibility);
	}, []);

	useEffect(() => () => abortRef.current?.abort(), []);

	useEffect(() => {
		if (!enabled || isStreaming || !key || context.revision <= 0) return;
		if (!recapIsStale(entry, context.revision)) return;
		if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
		if (!canAutoAttempt(key)) return;
		if (!claimRecapLease(key)) return;
		void run(false);
	}, [enabled, isStreaming, key, context.revision, entry, tick, run]);

	const refresh = useCallback(() => {
		void run(true);
	}, [run]);

	return { entry, phase, error, stale: recapIsStale(entry, context.revision), refresh };
}

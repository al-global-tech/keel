import { useCallback, useEffect, useRef, useState } from "react";
import type { SessionRow, SessionRowsFrame } from "./types";
import { normalizeSessionPathKey } from "./use-chat";

type Request = { type: "list_sessions"; path?: string; limit?: number; requestId?: string };

export function useSessionListRequests({
	send,
	ready,
	status,
	engine,

	connectionEpoch,
	cwd,
	sessionRows,
}: {
	send: (message: Request) => boolean;
	ready: boolean;
	status: string;
	engine?: string;
	connectionEpoch?: number;
	cwd: string;
	sessionRows?: Record<string, SessionRowsFrame>;
}) {

	const requests = useRef(
		new Map<
			string,
			{
				baseline?: SessionRow[];
				timer: ReturnType<typeof setTimeout>;
				deadline: number;

				limit?: number;
				requestId?: string;
				timedOut?: boolean;
			}
		>(),
	);
	const scope = `${ready}:${status}:${engine ?? ""}:${connectionEpoch ?? 0}`;
	const previousScope = useRef(scope);
	const [pending, setPending] = useState<Set<string>>(() => new Set());
	const [failed, setFailed] = useState<Set<string>>(() => new Set());
	const current = useRef({ cwd, sessionRows });
	current.current = { cwd, sessionRows };
	const remove = (values: Set<string>, key: string) => {
		if (!values.has(key)) return values;
		const next = new Set(values);
		next.delete(key);
		return next;
	};
	const expire = useCallback((key: string) => {
		const item = requests.current.get(key);
		if (item) item.timedOut = true;
		setPending((prev) => remove(prev, key));
		setFailed((prev) => new Set(prev).add(key));
	}, []);
	useEffect(() => {
		if (previousScope.current !== scope) {
			requests.current.clear();
			setPending(new Set());
			setFailed(new Set());
			previousScope.current = scope;
		}
		for (const [key, item] of requests.current) {
			if (!item.timedOut) item.timer = setTimeout(() => expire(key), Math.max(0, item.deadline - Date.now()));
		}
		return () => {
			for (const item of requests.current.values()) clearTimeout(item.timer);
		};
	}, [scope, expire]);
	useEffect(() => {
		for (const [key, item] of requests.current) {
			const frame = sessionRows?.[key];
			const response = frame?.rows;

			if (item.requestId ? frame?.requestId !== item.requestId : response === undefined || response === item.baseline)
				continue;
			clearTimeout(item.timer);
			requests.current.delete(key);
			setPending((prev) => remove(prev, key));
			setFailed((prev) => remove(prev, key));
		}
	}, [sessionRows, expire]);
	const request = useCallback(
		(message: Request) => {
			if (!ready || status !== "open") return false;
			const state = current.current;
			const key = normalizeSessionPathKey(message.path ?? state.cwd);
			const previous = requests.current.get(key);
			if (previous && !previous.timedOut && previous.limit === message.limit) return true;

			const requestId = message.requestId ?? `ls-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
			const outgoing = { ...message, requestId };
			if (!send(outgoing)) return false;
			if (previous) clearTimeout(previous.timer);
			const baseline = state.sessionRows?.[key]?.rows;
			const timer = setTimeout(() => expire(key), 20000);
			requests.current.set(key, { baseline, timer, deadline: Date.now() + 20000, limit: outgoing.limit, requestId });
			setPending((prev) => new Set(prev).add(key));
			setFailed((prev) => remove(prev, key));
			return true;
		},
		[send, ready, status, expire],
	);
	return { request, pending, failed };
}

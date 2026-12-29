import type { SubagentResumeResult, SubagentSnapshot, SubagentSteerReceipt } from "../subagents.js";
import { sessionIdFromSessionFile } from "../subagent-link.js";
import type { SubagentSpawnSpec } from "../domains/subagents/host.js";
import type { SubagentRegistry } from "../domains/subagents/registry.js";
import type { ClientRuntime } from "./client-runtime.js";

export interface ExternalSubagentBridge {
	engineIds?: readonly string[];
	spawn: (input: {
		engine: string;
		clientId: string;
		parentId: string;
		cwd: string;
		prompt: string;
		type?: string;
		templateName?: string;
		model?: string;
		thinking?: string;
		notifyOnDone?: boolean | "manual";
		persist?: boolean;
		title?: string;
	}) => Promise<{ convId?: string } | undefined>;
	get(
		id: string,
		clientId?: string,
	): SubagentSnapshot | { convId: string; detached: true; parentId?: undefined } | undefined;
	steer?(
		id: string,
		message: string,
		clientId?: string,
	): Promise<{ state?: string } | undefined> | { state?: string } | undefined;
	stop?(id: string, clientId?: string): Promise<void> | void;
	wait?(
		ids: string[],
		opts: { timeoutMs: number; signal?: AbortSignal },
		clientId?: string,
	):
		| Promise<{ reason: "settled" | "timeout" | "aborted" } | "settled" | "timeout" | "aborted">
		| { reason: "settled" | "timeout" | "aborted" }
		| "settled"
		| "timeout"
		| "aborted";
	parentIds?(): Iterable<string>;
	continue?(
		id: string,
		message: string,
		clientId?: string,
		allowedParents?: string[],
	): Promise<{ ok: boolean; convId?: string; parentId?: string; error?: string; previousState?: string } | undefined>;
	listPersisted?(clientId?: string): SubagentSnapshot[];
}

interface ExternalRunMeta {
	parentId: string;
	type?: string;
	title?: string;
	prompt?: string;
}

export interface ExternalSubagentSupport {
	snapshot(id: string): SubagentSnapshot | undefined;
	appendSnapshots(list: SubagentSnapshot[]): void;
	spawnForEngine(spec: SubagentSpawnSpec, engine: string, parentId: string): Promise<string>;
	handles(id: string): boolean;
	stop(id: string): Promise<void>;
	steer(id: string, message: string): Promise<SubagentSteerReceipt | undefined>;
	resume(id: string, selfIds: string[], message: string): Promise<SubagentResumeResult | undefined>;
	parentIds(): Set<string>;
	wrapRegistry<T extends SubagentRegistry>(registry: T): T;
}

export function createExternalSubagentSupport(input: {
	runtime: ClientRuntime;
	bridge: ExternalSubagentBridge | undefined;
}): ExternalSubagentSupport {
	const { runtime, bridge } = input;

	const externalRuns = new Map<string, ExternalRunMeta>();

	const snapshot = (id: string): SubagentSnapshot | undefined => {
		let meta = externalRuns.get(id);
		let snap: SubagentSnapshot | { convId: string; detached: true; parentId?: undefined } | undefined;
		try {
			snap = bridge?.get?.(id, runtime.clientId);
		} catch {
			snap = undefined;
		}

		if (snap && "detached" in snap) {
			externalRuns.delete(id);
			return undefined;
		}
		if (!meta) {

			let persistedSnap: SubagentSnapshot | undefined;
			if (!snap) {
				try {
					persistedSnap = bridge?.listPersisted?.().find((item) => item.convId === id);
				} catch {
					persistedSnap = undefined;
				}
			}
			const known = snap ?? persistedSnap;
			if (!known) return undefined;
			meta = {
				parentId: known.parentId ?? "",
				type: known.type,
				title: known.title,
				prompt: known.prompt,
			};
			externalRuns.set(id, meta);
			if (persistedSnap && !snap) return persistedSnap;
		}
		if (snap) return { ...snap, parentId: snap.parentId ?? meta.parentId };
		return {
			convId: id,
			type: meta.type ?? "general",
			title: meta.title ?? id,
			prompt: meta.prompt ?? "",
			state: "done",
			streaming: false,
			messageCount: 0,
			output: "",
			parentId: meta.parentId,
			persisted: false,
		};
	};

	const handles = (id: string): boolean => {
		if (externalRuns.has(id)) return true;
		try {
			return Boolean(bridge?.get?.(id, runtime.clientId));
		} catch {
			return false;
		}
	};

	const appendSnapshots = (list: SubagentSnapshot[]): void => {
		const seen = new Set(list.map((s) => s.convId));
		for (const id of externalRuns.keys()) {
			if (seen.has(id)) continue;
			const snap = snapshot(id);
			if (snap) {
				seen.add(snap.convId);
				list.push(snap);
			}
		}

		let persisted: SubagentSnapshot[] = [];
		try {
			persisted = bridge?.listPersisted?.(runtime.clientId) ?? [];
		} catch {
			persisted = [];
		}
		for (const snap of persisted) {
			if (seen.has(snap.convId)) continue;
			seen.add(snap.convId);
			list.push(snap);
		}
	};

	const spawnForEngine = async (spec: SubagentSpawnSpec, engine: string, parentId: string): Promise<string> => {
		if (!bridge || typeof bridge.spawn !== "function")
			throw new Error("跨引擎子代理不可用：宿主没有接上 externalSubagents 桥");
		const parentConv = runtime.registry.get(parentId);

		const parentOpened = runtime.options?.sessions?.get?.(parentId);
		const durableParentId =
			parentOpened?.sessionId ?? sessionIdFromSessionFile(parentConv?.meta.sessionFile) ?? parentId;
		const titleLine = (spec.prompt.split("\n")[0] ?? "").trim().slice(0, 40) || spec.prompt.slice(0, 40);
		const res = await bridge.spawn({
			engine,
			clientId: runtime.clientId,
			parentId: durableParentId,
			cwd: spec.cwd ?? parentConv?.meta.cwd ?? runtime.cwd,
			prompt: spec.prompt,
			type: spec.type,
			...(spec.templateName ? { templateName: spec.templateName } : {}),
			...(spec.model ? { model: spec.model } : {}),
			...(spec.thinking ? { thinking: spec.thinking } : {}),
			...(spec.notifyOnDone !== undefined ? { notifyOnDone: spec.notifyOnDone } : {}),

			persist: spec.persist !== false,
			title: titleLine,
		});
		const xconvId = res?.convId;
		if (!xconvId) throw new Error(`跨引擎子代理启动失败（${engine} 引擎没有返回会话 id）`);
		externalRuns.set(xconvId, { parentId, type: spec.type, title: titleLine, prompt: spec.prompt });
		return xconvId;
	};

	const stop = async (id: string): Promise<void> => {
		try {
			await bridge?.stop?.(id, runtime.clientId);
		} catch {}
	};

	const steer = async (id: string, message: string): Promise<SubagentSteerReceipt | undefined> => {
		if (!handles(id)) return undefined;
		try {
			const res = await bridge?.steer?.(id, message, runtime.clientId);
			const state = res?.state;
			return {
				state:
					state === "delivered" || state === "queued" || state === "restarted" || state === "missed"
						? state
						: ("queued" as const),
			};
		} catch {
			return { state: "missed" };
		}
	};

	const resume = async (id: string, selfIds: string[], message: string): Promise<SubagentResumeResult | undefined> => {
		if (!bridge?.continue) return undefined;
		let res: Awaited<ReturnType<NonNullable<ExternalSubagentBridge["continue"]>>>;
		try {
			res = await bridge.continue(id, message, runtime.clientId, selfIds);
		} catch (error) {
			return { ok: false, error: error instanceof Error ? error.message : String(error), runId: id };
		}
		if (!res) return undefined;
		if (!res.ok) return { ok: false, error: res.error ?? "not_found", runId: id };
		if (res.parentId && selfIds.length > 0) {
			const wanted = new Set(selfIds.filter(Boolean).map((x) => x.toLowerCase()));
			if (!wanted.has(res.parentId.toLowerCase())) return { ok: false, error: "parent_missing", runId: id };
		}
		const prev = res.previousState;
		const previousState: SubagentResumeResult["previousState"] =
			prev === "failed" || prev === "canceled" || prev === "blocked" || prev === "dismissed" || prev === "interrupted"
				? prev
				: prev === "running"
					? "interrupted"
					: "done";
		return { ok: true, runId: id, convId: res.convId ?? id, mode: "continue", previousState };
	};

	const parentIds = (): Set<string> => {
		const out = new Set<string>();
		for (const [id, meta] of externalRuns) {
			let alive = true;
			try {
				alive = Boolean(bridge?.get?.(id));
			} catch {
				alive = false;
			}
			if (alive && meta.parentId) out.add(meta.parentId);
		}

		try {
			for (const id of bridge?.parentIds?.() ?? []) out.add(id);
		} catch {}
		return out;
	};

	const wrapRegistry = <T extends SubagentRegistry>(registry: T): T => {

		const wrapped = Object.create(registry) as T;
		wrapped.waitForSettle = (async (ids: string[], opts: { timeoutMs: number; signal?: AbortSignal }) => {
			const localIds = ids.filter((id) => !externalRuns.has(id));
			const remoteIds = ids.filter((id) => externalRuns.has(id));
			if (remoteIds.length === 0) return registry.waitForSettle(ids, opts);
			const waits: Promise<{ reason: "settled" | "timeout" | "aborted" }>[] = [];
			if (localIds.length > 0) waits.push(registry.waitForSettle(localIds, opts));
			if (bridge && typeof bridge.wait === "function") {
				waits.push(
					Promise.resolve(bridge.wait(remoteIds, opts, runtime.clientId)).then((r) =>
						typeof r === "string" ? { reason: r } : r,
					),
				);
			}
			if (waits.length === 0) return registry.waitForSettle(localIds, opts);
			return Promise.race(waits);
		}) as T["waitForSettle"];
		return wrapped;
	};

	return { snapshot, appendSnapshots, spawnForEngine, handles, stop, steer, resume, parentIds, wrapRegistry };
}

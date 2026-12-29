import { existsSync } from "node:fs";
import { join } from "node:path";
import type { UiPluginAgentTool, UiPluginInfo, UiPluginUi } from "../../shared/protocol.js";
import { pick, type ServerLang } from "../i18n.js";
import type { MarkerTool } from "../markers/index.js";
import { flushPluginCatalog } from "../plugin-catalog.js";
import type { PluginInbox } from "../plugin-inbox.js";
import type { PluginLogEntry } from "../plugin-logs.js";
import { sortByRequires, type UiRuntimeUi } from "../plugin-manifest.js";
import { flushScheduleRecords } from "../plugin-schedule.js";
import { flushQueuedJson } from "../plugin-secrets.js";
import type { AgentToolTable, PluginBgTask, PluginCommandDef, PluginLoadScope } from "./contracts.js";
import { PluginEffectStack, type GateRecord, type LoadedPlugin } from "./contracts.js";
import type { PluginDeliveryEntry } from "./manager-delivery.js";

export interface PluginLifecycleHost {
	readonly loaded: Map<string, LoadedPlugin>;
	readonly attempted: Set<string>;
	readonly staleCodeWarned: Set<string>;
	readonly loadingByScope: Map<PluginLoadScope, Promise<UiPluginInfo[]>>;
	readonly pluginsDir: string;
	readonly proxyRoutes: Map<string, { pluginId: string; host: string; port: number }>;
	readonly pluginServices: Map<string, { pluginId: string; service: unknown }>;
	readonly serviceListeners: Map<string, Set<(service: unknown | undefined) => void>>;
	readonly messageHandlers: Map<string, Set<(payload: unknown, from?: string) => void>>;
	readonly uiRuntime: Map<string, UiRuntimeUi>;
	readonly uiBase: Map<string, UiPluginUi>;
	readonly manifestDiags: Map<string, string[]>;
	readonly runtimeDiags: Map<string, string[]>;
	readonly pluginLogs: Map<string, PluginLogEntry[]>;
	readonly ledgers: Map<string, PluginDeliveryEntry>;
	readonly inboxes: Map<string, PluginInbox>;
	readonly activatingGates: Map<string, GateRecord>;
	readonly activatingEffects: Set<PluginEffectStack>;
	readonly pluginBgTasks: Map<string, Map<string, PluginBgTask>>;
	readonly agentTools: Map<string, AgentToolTable>;
	readonly pluginMarkers: Map<string, Map<string, MarkerTool<unknown>>>;
	readonly pluginCommands: Map<string, Map<string, PluginCommandDef>>;
	readonly grants: { flush(): Promise<void> };
	readonly permGrants: { flush(): Promise<void> };

	epochCounter: number;
	lifecycleGeneration: number;
	reloading: Promise<UiPluginInfo[]> | undefined;
	panelPushTimer: ReturnType<typeof setTimeout> | null;
	panelSweepTimer: ReturnType<typeof setInterval> | null;
	scan(lang?: () => ServerLang): Promise<UiPluginInfo[]>;
	activate(info: UiPluginInfo, lang?: () => ServerLang): Promise<void>;
	setFrozenRefusal(info: UiPluginInfo, message: string, detail: string): void;
	cascadeRequiresRefusals(found: UiPluginInfo[], lang?: () => ServerLang): string[];
	agentToolsSnapshot(pluginId: string): UiPluginAgentTool[];
}
export function ensureLoaded(
	host: PluginLifecycleHost,
	lang?: () => ServerLang,
	opts?: { scope?: PluginLoadScope },
): Promise<UiPluginInfo[]> {
	const scope: PluginLoadScope = opts?.scope ?? "all";
	const running = host.loadingByScope.get(scope);
	if (running) return running;
	const pending = loadGeneration(host, host.lifecycleGeneration, lang, scope).finally(() => {
		if (host.loadingByScope.get(scope) === pending) host.loadingByScope.delete(scope);
	});
	host.loadingByScope.set(scope, pending);
	return pending;
}

export function ensureAlwaysOnLoaded(host: PluginLifecycleHost, lang?: () => ServerLang): Promise<UiPluginInfo[]> {
	return ensureLoaded(host, lang, { scope: "alwaysOn" });
}

export async function rescanAlwaysOn(host: PluginLifecycleHost, lang?: () => ServerLang): Promise<UiPluginInfo[]> {
	// eslint-disable-next-line unicorn/no-useless-spread -- snapshot: deactivateEntry mutates this.loaded mid-loop
	for (const [id, p] of [...host.loaded]) {
		if (p.info.alwaysOn !== true || !p.info.error) continue;
		deactivateEntry(host, id, p);
		host.attempted.delete(id);
	}
	return ensureAlwaysOnLoaded(host, lang);
}

export function alwaysOnSnapshot(host: PluginLifecycleHost): {
	id: string;
	version?: string;
	active: boolean;
	error?: string;
	diagnostics: string[];
}[] {
	const out: { id: string; version?: string; active: boolean; error?: string; diagnostics: string[] }[] = [];
	for (const [id, p] of host.loaded) {
		if (p.info.alwaysOn !== true) continue;
		out.push({
			id,
			...(p.info.version ? { version: p.info.version } : {}),
			active: !p.info.error,
			...(p.info.error ? { error: p.info.error } : {}),
			diagnostics: (p.info.diagnostics ?? []).slice(0, 10),
		});
	}
	return out;
}
export async function loadGeneration(
	host: PluginLifecycleHost,
	generation: number,
	lang?: () => ServerLang,
	scope: PluginLoadScope = "all",
): Promise<UiPluginInfo[]> {
	const l = lang?.() ?? "en";
	const found = await host.scan(lang);
	if (generation !== host.lifecycleGeneration) return [];
	const byId = new Map(found.map((f) => [f.id, f]));
	const scannedIds = new Set(byId.keys());
	const { order, cyclic } = sortByRequires(
		found.map((f) => f.id),
		(id) => (byId.get(id)?.requires?.plugins ?? []).filter((d) => scannedIds.has(d)),
	);
	for (const cycId of cyclic) {
		const info = byId.get(cycId)!;
		if (host.loaded.has(info.id) || host.attempted.has(info.id)) continue;
		const msg = pick(
			l,
			`插件 requires 存在循环依赖（${cycId}）—— 请先解环再激活`,
			`Plugin has cyclic requires (${cycId}) — break the cycle first`,
			"plugins.requires.cycle",
			{ id: cycId },
		);
		host.setFrozenRefusal(info, msg, `cyclic requires (${cycId})`);
	}
	for (const id of order) {
		const info = byId.get(id)!;
		if (host.loaded.has(info.id) || host.attempted.has(info.id)) continue;
		if (!existsSync(join(host.pluginsDir, info.id, "index.mjs"))) continue;
		if (scope === "alwaysOn" && info.alwaysOn !== true) continue;
		await host.activate(info, lang);
		if (generation !== host.lifecycleGeneration) return [];
	}
	// eslint-disable-next-line unicorn/no-useless-spread -- snapshot: handlers may unsubscribe mid-emit
	for (const [id, p] of [...host.loaded]) {
		if (!found.some((f) => f.id === id)) {
			deactivateEntry(host, id, p);
		}
	}
	host.cascadeRequiresRefusals(found, lang);
	return found.map((f) => {
		const loaded = host.loaded.get(f.id);
		const base = loaded?.info ?? f;
		const withPhase: UiPluginInfo = { ...base, active: Boolean(loaded) };

		if (loaded && f.version && base.version && f.version !== base.version) {
			withPhase.staleVersion = f.version;
			const warnKey = `${f.id}@${base.version}->${f.version}`;
			if (!host.staleCodeWarned.has(warnKey)) {
				host.staleCodeWarned.add(warnKey);
				console.warn(`[plugin:${f.id}] 代码已更新到 v${f.version}（当前运行 v${base.version}）：重启服务后生效`);
			}
		}
		const agentTools = host.agentToolsSnapshot(f.id);
		if (agentTools.length) return { ...withPhase, agentTools };
		const { agentTools: _drop, ...rest } = withPhase as UiPluginInfo & { agentTools?: unknown };
		return rest;
	});
}
export function releaseEntry(host: PluginLifecycleHost, p: LoadedPlugin, opts?: { quiet?: boolean }): void {
	const failed = p.effects?.release() ?? [];
	if (failed.length > 0)
		console.warn(`[plugin:${p.info.id}] ${failed.length} effect(s) failed to clean up: ${failed.join(", ")}`);
	for (const [prefix, hit] of host.proxyRoutes) {
		if (hit.pluginId === p.info.id) host.proxyRoutes.delete(prefix);
	}
	for (const [name, hit] of host.pluginServices) {
		if (hit.pluginId === p.info.id) {
			host.pluginServices.delete(name);

			const listeners = opts?.quiet ? undefined : host.serviceListeners.get(name);
			if (listeners) {
				for (const fn of listeners) {
					try {
						fn(undefined);
					} catch {}
				}
			}
		}
	}
}
export function runDeactivate(id: string, deactivate?: () => void): void {
	if (!deactivate) return;

	try {
		void Promise.resolve(deactivate()).catch((err: unknown) => {
			console.error(`[plugin:${id}] deactivate failed:`, err);
		});
	} catch (err) {
		console.error(`[plugin:${id}] deactivate failed:`, err);
	}
}

export function deactivateEntry(
	host: PluginLifecycleHost,
	id: string,
	p: LoadedPlugin,
	opts?: { quiet?: boolean },
): void {
	runDeactivate(id, p.deactivate);
	releaseEntry(host, p, opts);
	host.loaded.delete(id);
	host.messageHandlers.delete(id);
	host.attempted.delete(id);
	host.uiRuntime.delete(id);
	host.uiBase.delete(id);
	host.manifestDiags.delete(id);
	host.runtimeDiags.delete(id);
	host.pluginLogs.delete(id);

	if (!opts?.quiet) {
		host.epochCounter += 1;
		console.log(`[plugin:${id}] removed`);
	}
}
export async function dispose(host: PluginLifecycleHost): Promise<void> {
	host.lifecycleGeneration += 1;
	host.loadingByScope.clear();
	host.reloading = undefined;
	await Promise.all([...host.ledgers.values()].map((entry) => entry.delivery.dispose()));
	host.ledgers.clear();
	host.inboxes.clear();
	host.activatingGates.clear();
	for (const effects of host.activatingEffects) effects.release();
	host.activatingEffects.clear();

	for (const [id, p] of [...host.loaded]) {
		for (const t of host.pluginBgTasks.get(id)?.values() ?? []) {
			try {
				t.stop?.();
			} catch {}
		}
		deactivateEntry(host, id, p, { quiet: true });
	}

	host.pluginServices.clear();
	host.serviceListeners.clear();
	host.agentTools.clear();
	host.pluginMarkers.clear();
	host.pluginCommands.clear();
	host.uiRuntime.clear();
	host.uiBase.clear();
	host.proxyRoutes.clear();
	host.pluginBgTasks.clear();
	host.messageHandlers.clear();
	host.attempted.clear();
	host.manifestDiags.clear();
	host.runtimeDiags.clear();
	host.pluginLogs.clear();
	if (host.panelPushTimer) {
		clearTimeout(host.panelPushTimer);
		host.panelPushTimer = null;
	}
	if (host.panelSweepTimer) {
		clearInterval(host.panelSweepTimer);
		host.panelSweepTimer = null;
	}

	await flushPersistence(host);
}

export async function flushPersistence(host: PluginLifecycleHost): Promise<void> {
	await Promise.all([
		flushQueuedJson(),
		flushPluginCatalog(),
		flushScheduleRecords(),
		host.grants.flush(),
		host.permGrants.flush(),
	]);
}

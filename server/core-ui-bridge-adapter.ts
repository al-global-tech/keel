import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import type {
	UiBridgePort,
	UiCliInstallResult,
	UiCliProbe,
	UiDialogSurface,
	UiOverlaySurface,
} from "./core/runtime/contracts/ui-bridge.js";
import { ENGINE_CATALOG } from "../shared/engine-catalog.js";
import { runProcess } from "./run-process.js";
import { WebUIContext } from "./webui-context.js";

export interface CoreUiBridgeTables {
	readonly dialogs: UiDialogSurface;
	readonly overlays: UiOverlaySurface;

	forConversation?(conversationId: string): unknown;

	refresh?(): void;

	syncCurrent?(): void;

	releaseConversation?(conversationId: string): void;

	transferConversation?(from: string, to: string): void;

	dispose?(): void;
}

export interface CoreUiBridgeSinks {

	webUi: CoreUiBridgeTables;

	onDispose?: () => void;

	agentDir?: string;

	hasAvailableModels?(): boolean;

	isCliInstalled?(): boolean;

	invalidateProbe?(): void;

	runInstall?(): Promise<UiCliInstallResult>;
}

const PI_PACKAGE = ENGINE_CATALOG.pi.packageName;
const INSTALL_TIMEOUT_MS = 180_000;

const CONFIGURED_TTL_MS = 2_000;
const INSTALLED_TTL_MS = 10_000;

function piCliOnPath(): boolean {
	if (process.env.PI_PORTABLE === "1") return true;
	for (const dir of (process.env.PATH ?? "").split(delimiter)) {
		if (!dir) continue;
		if (existsSync(join(dir, "pi"))) return true;
		if (process.platform === "win32" && (existsSync(join(dir, "pi.cmd")) || existsSync(join(dir, "pi.exe")))) {
			return true;
		}
	}
	return false;
}

function hasProviderCredentials(agentDir: string | undefined): boolean {
	if (!agentDir) return false;
	for (const [file, key] of [
		["auth.json", undefined],
		["models.json", "providers"],
	] as const) {
		try {
			const path = join(agentDir, file);
			if (!existsSync(path)) continue;
			const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
			const target = key ? (parsed?.[key] as Record<string, unknown> | undefined) : parsed;
			if (target && typeof target === "object" && Object.keys(target).length > 0) return true;
		} catch {

		}
	}
	return false;
}

async function defaultInstall(agentDir: string | undefined): Promise<UiCliInstallResult> {
	if (agentDir) mkdirSync(agentDir, { recursive: true });
	const result = await runProcess({
		cmd: "npm",
		args: ["i", "-g", PI_PACKAGE],
		timeoutMs: INSTALL_TIMEOUT_MS,
	});
	const output = `${result.stdout}${result.stderr}` || (result.spawnError ?? "");
	return { ok: result.code === 0, code: result.code, output };
}

export function createCoreUiBridge(sinks: CoreUiBridgeSinks): UiBridgePort {
	let configuredCache: { at: number; value: boolean } | null = null;
	let installedCache: { at: number; value: boolean } | null = null;

	const probe = (): UiCliProbe => {
		const now = Date.now();
		if (!configuredCache || now - configuredCache.at >= CONFIGURED_TTL_MS) {
			const value = (sinks.hasAvailableModels?.() ?? false) || hasProviderCredentials(sinks.agentDir);
			configuredCache = { at: now, value };
		}
		if (!installedCache || now - installedCache.at >= INSTALLED_TTL_MS) {
			const value = sinks.isCliInstalled?.() ?? piCliOnPath();
			installedCache = { at: now, value };
		}
		return { piConfigured: configuredCache.value, piAgentInstalled: installedCache.value };
	};

	return {
		dialogs: sinks.webUi.dialogs,
		overlays: sinks.webUi.overlays,

		uiContextFor: (conversationId) =>
			conversationId ? sinks.webUi.forConversation?.(conversationId) : WebUIContext.headless(),
		refresh: () => sinks.webUi.refresh?.(),
		syncCurrent: () => sinks.webUi.syncCurrent?.(),

		releaseConversation: (conversationId) => sinks.webUi.releaseConversation?.(conversationId),
		transferConversation: (from, to) => sinks.webUi.transferConversation?.(from, to),
		dispose: () => {
			sinks.webUi.dispose?.();
			sinks.onDispose?.();
		},
		async installCli(): Promise<UiCliInstallResult> {
			try {
				return await (sinks.runInstall?.() ?? defaultInstall(sinks.agentDir));
			} finally {

				installedCache = null;
				configuredCache = null;
				sinks.invalidateProbe?.();
			}
		},
		probe,
	};
}

export interface CoreUiBridgesOptions extends Omit<CoreUiBridgeSinks, "webUi"> {}

export class CoreUiBridges {
	private readonly ports = new Map<string, UiBridgePort>();

	constructor(private readonly options: CoreUiBridgesOptions) {}

	portOf(clientId: string, tables: CoreUiBridgeTables, onDispose?: () => void): UiBridgePort {
		const existing = this.ports.get(clientId);
		if (existing) return existing;
		const created = createCoreUiBridge({
			...this.options,
			webUi: tables,
			onDispose: () => {
				this.ports.delete(clientId);
				onDispose?.();
			},
		});
		this.ports.set(clientId, created);
		return created;
	}

	forget(clientId: string): void {
		this.ports.delete(clientId);
	}

	size(): number {
		return this.ports.size;
	}
}

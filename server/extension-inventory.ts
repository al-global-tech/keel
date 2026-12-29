import type { UiExtensionInventoryHealth, UiMcpServer } from "../shared/protocol.js";
import type { UiExtensionInventoryEntry, UiExtensionInventorySource } from "../shared/protocol.js";

export type { UiExtensionInventoryEntry, UiExtensionInventorySource, UiExtensionInventoryHealth };

export interface SdkBuiltinInput {
	name: string;
	replaceable?: boolean;
	hidden?: boolean;
}

export interface WebuiPluginInput {
	id: string;
	name?: string;
	version?: string;
	description?: string;
	error?: string;
	active?: boolean;
}

export interface McpServerInput {
	name: string;
	scope: "global" | "project";
	enabled?: boolean;
	description?: string;
	status?: string;
	error?: string;
	tools?: Array<{ name: string; description?: string }>;
}

export interface ExtensionInventoryInput {
	sdkBuiltins: SdkBuiltinInput[];
	disabledExtensions: readonly string[];
	plugins: WebuiPluginInput[];
	disabledPlugins: readonly string[];
	mcpServers: McpServerInput[];
}

function isCliSwitchable(builtin: SdkBuiltinInput): boolean {

	if (builtin.hidden) return false;
	return true;
}

export function resolveMcpHealth(s: Pick<McpServerInput, "enabled" | "status" | "error">): {
	health: UiExtensionInventoryHealth;
	error?: string;
} {
	const err = typeof s.error === "string" && s.error.trim() ? s.error.trim() : undefined;
	if (err) return { health: "error", error: err };
	if (s.enabled === false) return { health: "stopped" };
	const status = typeof s.status === "string" ? s.status.trim() : "";
	if (status === "running") return { health: "online" };
	if (status === "error") return { health: "error" };
	if (status === "stopped") return { health: "offline" };
	return { health: "unknown" };
}

export function buildExtensionInventory(input: ExtensionInventoryInput): UiExtensionInventoryEntry[] {
	const disabledExts = new Set(input.disabledExtensions ?? []);
	const disabledPlugins = new Set(input.disabledPlugins ?? []);
	const out: UiExtensionInventoryEntry[] = [];

	for (const b of input.sdkBuiltins ?? []) {
		const name = String(b.name ?? "").trim();
		if (!name) continue;
		const switchable = isCliSwitchable(b);
		out.push({
			name,
			source: "cli",
			enabled: switchable ? !disabledExts.has(name) : true,
			description: b.hidden
				? `Pi CLI 内置扩展（随 agentDir 继承，隐藏加载） / Built-in Pi CLI extension (inherited via agentDir, hidden)`
				: `Pi CLI 扩展（随 agentDir 继承） / Pi CLI extension (inherited via agentDir)`,
			...(switchable ? {} : { switchable: false as const }),
		});
	}

	for (const p of input.plugins ?? []) {
		const id = String((p as { id?: unknown }).id ?? "").trim();
		if (!id) continue;
		const err = typeof p.error === "string" && p.error.trim() ? p.error.trim() : undefined;
		out.push({
			name: id,
			source: "webui",
			enabled: !disabledPlugins.has(id) && p.active !== false,
			version: typeof p.version === "string" ? p.version : undefined,
			description:
				typeof p.description === "string" && p.description.trim()
					? p.description.trim()
					: typeof p.name === "string" && p.name.trim() && p.name.trim() !== id
						? p.name.trim()
						: `WebUI 专属插件（可写） / WebUI-specific plugin (writable)`,
			...(err ? { error: err, health: "error" as const } : {}),
		});
	}

	for (const s of input.mcpServers ?? []) {
		const rawName = String((s as { name?: unknown }).name ?? "").trim();
		if (!rawName) continue;

		const scope = s.scope === "project" ? "project" : "global";
		const { health, error: healthError } = resolveMcpHealth(s);
		const toolCount = Array.isArray(s.tools) ? s.tools.length : undefined;
		out.push({
			name: `mcp:${scope}:${rawName}`,
			source: "external",
			enabled: s.enabled !== false,
			description:
				typeof s.description === "string" && s.description.trim()
					? s.description.trim()
					: `MCP 服务器（${scope}，随 agentDir/cwd 继承） / MCP server (${scope}, inherited via agentDir/cwd)`,
			health,
			...(typeof toolCount === "number" ? { toolCount } : {}),
			...(healthError ? { error: healthError } : {}),
		});
	}

	const order: Record<UiExtensionInventorySource, number> = { cli: 0, webui: 1, external: 2 };
	out.sort((a, b) => order[a.source] - order[b.source] || a.name.localeCompare(b.name));
	return out;
}

export interface ExtensionInventoryDeps {
	getSdkBuiltins: () => Promise<SdkBuiltinInput[]> | SdkBuiltinInput[];
	getDisabledExtensions: () => readonly string[] | Promise<readonly string[]>;
	getPlugins: () => Promise<WebuiPluginInput[]> | WebuiPluginInput[];
	getDisabledPlugins: () => readonly string[] | Promise<readonly string[]>;
	getMcpServers: () => Promise<McpServerInput[]> | McpServerInput[];

	probeMcp?: (server: McpServerInput) => Promise<Partial<McpServerInput> | void> | Partial<McpServerInput> | void;
}

export async function collectExtensionInventory(
	deps: ExtensionInventoryDeps,
): Promise<{ entries: UiExtensionInventoryEntry[]; errors: string[] }> {
	const errors: string[] = [];
	let sdkBuiltins: SdkBuiltinInput[] = [];
	let disabledExtensions: readonly string[] = [];
	let plugins: WebuiPluginInput[] = [];
	let disabledPlugins: readonly string[] = [];
	let mcpServers: McpServerInput[] = [];

	try {
		sdkBuiltins = (await deps.getSdkBuiltins()) ?? [];
	} catch (error) {
		const msg = error instanceof Error ? error.message : String(error);
		errors.push(`cli: ${msg}`);
	}
	try {
		disabledExtensions = (await deps.getDisabledExtensions()) ?? [];
	} catch (error) {
		const msg = error instanceof Error ? error.message : String(error);
		errors.push(`disabledExtensions: ${msg}`);
	}
	try {
		plugins = (await deps.getPlugins()) ?? [];
	} catch (error) {
		const msg = error instanceof Error ? error.message : String(error);
		errors.push(`webui: ${msg}`);
		plugins = [];
	}
	try {
		disabledPlugins = (await deps.getDisabledPlugins()) ?? [];
	} catch (error) {
		const msg = error instanceof Error ? error.message : String(error);
		errors.push(`disabledPlugins: ${msg}`);
	}
	try {
		mcpServers = (await deps.getMcpServers()) ?? [];
	} catch (error) {
		const msg = error instanceof Error ? error.message : String(error);
		errors.push(`mcp: ${msg}`);
		mcpServers = [];
	}

	if (typeof deps.probeMcp === "function" && mcpServers.length > 0) {
		const probed: McpServerInput[] = [];
		for (const s of mcpServers) {
			try {
				const patch = (await deps.probeMcp(s)) as Partial<McpServerInput> | void;
				if (patch && typeof patch === "object") probed.push({ ...s, ...patch });
				else probed.push(s);
			} catch (error) {
				const msg = error instanceof Error ? error.message : String(error);
				const prev =
					typeof s.error === "string" && s.error.trim() ? `${s.error.trim()}; probe: ${msg}` : `probe: ${msg}`;
				probed.push({ ...s, error: prev });
			}
		}
		mcpServers = probed;
	}

	const entries = buildExtensionInventory({
		sdkBuiltins,
		disabledExtensions,
		plugins,
		disabledPlugins,
		mcpServers: mcpServers as McpServerInput[],
	});

	for (const e of errors) {
		const [source] = e.split(":");
		const src = source.trim() === "cli" ? "cli" : source.trim() === "webui" ? "webui" : "external";
		entries.push({
			name: `__load_error__:${source.trim()}`,
			source: src as UiExtensionInventorySource,
			enabled: false,
			error: e,
			health: "error",
		});
	}
	return { entries, errors };
}

export function mcpServersToInput(servers: UiMcpServer[]): McpServerInput[] {
	return (servers ?? []).map((s) => ({
		name: s.name,
		scope: s.scope,
		enabled: s.enabled,
		description: (s as { description?: unknown }).description as string | undefined,
		status: (s as { status?: unknown }).status as string | undefined,
		error: (s as { error?: unknown }).error as string | undefined,
		tools: Array.isArray((s as { tools?: unknown }).tools)
			? ((s as { tools?: Array<{ name?: unknown; description?: unknown }> }).tools ?? []).map((t) => ({
					name: String(t?.name ?? ""),
					...(typeof t?.description === "string" ? { description: t.description } : {}),
				}))
			: undefined,
	}));
}

import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { probeEngineCliVersion } from "../../engine-cli.js";
import { isModelProtocolSupportedByEngine, listCustomModelsFromConfig } from "../../model-resolver.js";
import { CliModelDiscoveryStore, type DiscoveredCliModel } from "../cli-model-discovery.js";
import type { DriverModelInfo } from "../driver-base.js";

export interface CodexCatalogOptions {
	executablePath?: string;
	agentDir?: string;
	dataDir?: string;
}

export async function probeCodex(
	executablePath?: string,
	refresh = false,
): Promise<{ available: boolean; version?: string; error?: string }> {
	const result = await probeEngineCliVersion("codex", executablePath, refresh);
	return result.available && result.version
		? { ...result, version: result.version.replace(/^codex(?:-cli)?\s+/i, "") }
		: result;
}

interface CodexModelsCacheEntry {
	mtimeMs: number;
	size: number;
	models: DiscoveredCliModel[];
}

const codexModelsCache = new Map<string, CodexModelsCacheEntry>();
const DEFAULT_CODEX_THINKING_LEVELS = ["minimal", "low", "medium", "high", "xhigh"];

function normalizeEffortList(raw: unknown): string[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const levels: string[] = [];
	for (const item of raw) {
		if (typeof item === "string" && item.trim()) {
			levels.push(item.trim());
		} else if (item && typeof item === "object") {
			const rec = item as Record<string, unknown>;
			const effort = rec.effort ?? rec.reasoningEffort ?? rec.level ?? rec.id;
			if (typeof effort === "string" && effort.trim()) {
				levels.push(effort.trim());
			}
		}
	}
	return levels.length > 0 ? Array.from(new Set(levels)) : undefined;
}

export function parseCodexModelsCache(rawText: string): DiscoveredCliModel[] {
	const cache = JSON.parse(rawText) as {
		models?: Array<Record<string, unknown>>;
	};
	const models: DiscoveredCliModel[] = [];
	const seen = new Set<string>(["default"]);
	for (const model of cache.models ?? []) {
		const slug = typeof model.slug === "string" ? model.slug : typeof model.id === "string" ? model.id : "";
		if (!slug || seen.has(slug)) continue;
		seen.add(slug);
		const displayName =
			typeof model.display_name === "string" && model.display_name
				? model.display_name
				: typeof model.displayName === "string" && model.displayName
					? model.displayName
					: slug;
		const supportedThinkingLevels = normalizeEffortList(
			model.supported_reasoning_levels ?? model.supportedReasoningEfforts ?? model.reasoning_efforts,
		);
		const defaultThinkingLevelRaw =
			model.default_reasoning_level ?? model.defaultReasoningEffort ?? model.default_reasoning_effort;
		const defaultThinkingLevel =
			typeof defaultThinkingLevelRaw === "string" && defaultThinkingLevelRaw.trim()
				? defaultThinkingLevelRaw.trim()
				: undefined;
		const rawInput = model.input_modalities ?? model.inputModalities ?? model.input;
		const input = Array.isArray(rawInput)
			? rawInput.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
			: undefined;
		const rawCtx = model.context_window ?? model.contextWindow ?? model.context_length ?? model.max_context_tokens;
		const contextWindow = typeof rawCtx === "number" && rawCtx > 0 ? rawCtx : undefined;
		const reasoning =
			supportedThinkingLevels !== undefined ? supportedThinkingLevels.some((l) => l !== "off") : undefined;
		models.push({
			id: slug,
			name: displayName,
			provider: "codex",
			...(reasoning !== undefined ? { reasoning } : {}),
			...(input ? { input, vision: input.includes("image") } : {}),
			...(supportedThinkingLevels ? { supportedThinkingLevels } : {}),
			...(defaultThinkingLevel ? { defaultThinkingLevel } : {}),
			...(contextWindow
				? { contextWindow, contextWindowSource: "discovered" as const }
				: { contextWindowSource: "unknown" as const }),
			discoverySource: "discovered",
		});
	}
	return models;
}

function readCodexModelsCache(cachePath: string): { models: DiscoveredCliModel[]; error?: string } {
	let mtimeMs: number;
	let size: number;
	try {
		const st = statSync(cachePath);
		mtimeMs = st.mtimeMs;
		size = st.size;
	} catch (err) {
		codexModelsCache.delete(cachePath);
		return { models: [], error: err instanceof Error ? err.message : String(err) };
	}

	const cached = codexModelsCache.get(cachePath);
	if (cached && cached.mtimeMs === mtimeMs && cached.size === size) {
		return { models: cached.models };
	}

	try {
		const models = parseCodexModelsCache(readFileSync(cachePath, "utf8"));
		codexModelsCache.set(cachePath, { mtimeMs, size, models });
		return { models };
	} catch (err) {
		codexModelsCache.delete(cachePath);
		return { models: [], error: err instanceof Error ? err.message : String(err) };
	}
}

export class CodexCatalog {
	private model = "default";
	private effort = "medium";
	private readonly discoveredModelsMap = new Map<string, DiscoveredCliModel>();
	private readonly discoveryStore?: CliModelDiscoveryStore;

	constructor(
		readonly cwd: string,
		private readonly options: CodexCatalogOptions = {},
	) {
		const storeDir = options.dataDir || options.agentDir;
		if (storeDir) this.discoveryStore = new CliModelDiscoveryStore(storeDir);
	}

	get currentModel(): string {
		return this.model;
	}

	get currentEffort(): string {
		return this.effort;
	}

	async setModel(modelId: string): Promise<void> {
		this.model = modelId.startsWith("codex/") ? modelId.slice("codex/".length) : modelId;
		const supported = this.getSupportedThinkingLevels(this.model);
		if (supported.length > 0 && !supported.includes(this.effort)) {
			this.effort = this.getDefaultThinkingLevel(this.model);
		}
	}

	setThinkingLevel(level: string): void {
		const supported = this.getSupportedThinkingLevels(this.model);
		this.effort = supported.includes(level) ? level : this.getDefaultThinkingLevel(this.model);
	}

	getDefaultThinkingLevel(modelId?: string): string {
		const bare = (modelId ?? this.model).replace(/^codex\//, "");
		const meta = this.discoveredModelsMap.get(bare);
		if (meta?.defaultThinkingLevel) return meta.defaultThinkingLevel;
		const supported = this.getSupportedThinkingLevels(bare);
		if (supported.includes("medium")) return "medium";
		return supported[0] ?? "medium";
	}

	getSupportedThinkingLevels(modelId?: string): string[] {
		const bare = (modelId ?? this.model).replace(/^codex\//, "");
		const meta = this.discoveredModelsMap.get(bare);
		if (meta?.supportedThinkingLevels && meta.supportedThinkingLevels.length > 0) {
			return [...meta.supportedThinkingLevels];
		}
		return [...DEFAULT_CODEX_THINKING_LEVELS];
	}

	getDiscoveryState() {
		return this.discoveryStore?.getState("codex");
	}

	async listModels(): Promise<DriverModelInfo[]> {
		const rows: DriverModelInfo[] = [
			{
				id: "default",
				name: "Codex config default",
				provider: "codex",
				supportedThinkingLevels: [...DEFAULT_CODEX_THINKING_LEVELS],
				defaultThinkingLevel: "medium",
				contextWindowSource: "unknown",
				discoverySource: "builtin",
			},
		];
		const cachePath = join(process.env.CODEX_HOME || join(homedir(), ".codex"), "models_cache.json");
		const parsed = readCodexModelsCache(cachePath);
		let discovered: DiscoveredCliModel[] = parsed.models;
		if (discovered.length > 0 && this.discoveryStore) {
			discovered = this.discoveryStore.recordSuccess("codex", discovered).models;
		} else if (discovered.length === 0 && this.discoveryStore) {
			const fallbackState = parsed.error
				? this.discoveryStore.recordFailure("codex", parsed.error)
				: this.discoveryStore.getState("codex");
			discovered = fallbackState.models;
		}
		this.discoveredModelsMap.clear();
		for (const model of discovered) {
			this.discoveredModelsMap.set(model.id, model);
			rows.push({
				id: model.id,
				name: model.name,
				provider: model.provider ?? "codex",
				...(model.reasoning !== undefined ? { reasoning: model.reasoning } : {}),
				...(model.vision !== undefined ? { vision: model.vision } : {}),
				...(model.input ? { input: model.input } : {}),
				...(model.supportedThinkingLevels ? { supportedThinkingLevels: model.supportedThinkingLevels } : {}),
				...(model.defaultThinkingLevel ? { defaultThinkingLevel: model.defaultThinkingLevel } : {}),
				...(model.contextWindow ? { contextWindow: model.contextWindow } : {}),
				...(model.contextWindowSource ? { contextWindowSource: model.contextWindowSource } : {}),
				...(model.discoverySource ? { discoverySource: model.discoverySource } : {}),
			});
		}
		if (this.options.agentDir) {
			const custom = listCustomModelsFromConfig(this.options.agentDir, (entry) =>
				isModelProtocolSupportedByEngine("codex", entry, entry.baseUrl),
			);
			for (const c of custom) {
				const id = `${c.providerId}/${c.modelId}`;
				if (!rows.some((row) => row.id === id)) {
					rows.push({
						id,
						name: c.name,
						provider: c.providerId,
						discoverySource: "override",
					});
				}
			}
		}
		return rows;
	}
}

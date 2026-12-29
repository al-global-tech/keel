import { homedir } from "node:os";
import { join } from "node:path";
import {
	anthropicBaseUrlFromOpenAi,
	isModelProtocolSupportedByEngine,
	listCustomModelsFromConfig,
	resolveModelProtocol,
	resolveProviderCredential,
} from "../../model-resolver.js";
import { probeEngineCliVersion } from "../../engine-cli.js";
import { discoverDiskSkills } from "../../skill-discovery.js";

export interface ClaudeCatalogOptions {
	agentDir?: string;

	dataDir?: string;

	defaultModel?: string;
}

export const CLAUDE_CODE_MODELS: ReadonlyArray<{ id: string; name: string }> = [
	{ id: "default", name: "Default (Claude Code config)" },
	{ id: "opus", name: "Opus (latest)" },
	{ id: "sonnet", name: "Sonnet (latest)" },
	{ id: "haiku", name: "Haiku (latest)" },
];

export function normalizeClaudeModelId(modelId: string): string {
	const prefixed = modelId.startsWith("claude-code/");
	const bare = prefixed ? modelId.slice("claude-code/".length) : modelId;
	if (!bare.startsWith("claude-3-")) return modelId;
	return prefixed ? "claude-code/default" : "default";
}

export interface ClaudeModelTarget {

	model: string;

	provider: string | null;
}

export function splitClaudeModelId(modelId: string): ClaudeModelTarget {
	const slash = modelId.indexOf("/");
	if (slash < 0) return { model: modelId, provider: null };
	const provider = modelId.slice(0, slash);
	return {
		model: modelId.slice(slash + 1),
		provider: provider && provider !== "claude-code" ? provider : null,
	};
}

export function resolveClaudeModelId(defaultModel?: string): string {
	return normalizeClaudeModelId(defaultModel ?? "default");
}

export function resolveClaudeAgentDir(agentDir?: string): string {
	return agentDir || process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
}

export const CLAUDE_MAX_INLINE_IMAGE_BYTES = 5 * 1024 * 1024;

export const CLAUDE_PERMISSION_MODES = [
	"acceptEdits",
	"auto",
	"manual",
	"dontAsk",
	"plan",
	"bypassPermissions",
] as const;

export const CLAUDE_THINKING_LEVELS: readonly string[] = ["off", "low", "medium", "high", "xhigh", "max"];

const DEFAULT_PERMISSION_MODE = "bypassPermissions";

let permissionModeOverride: string | null = null;

export function setClaudePermissionMode(mode: string | null): void {
	permissionModeOverride = mode;
}

export const CLAUDE_PERMISSION_MODE_OPTIONS = [...CLAUDE_PERMISSION_MODES];

export function currentClaudePermissionMode(): string {
	const raw = (permissionModeOverride ?? process.env.KEEL_CLAUDE_PERMISSION_MODE ?? DEFAULT_PERMISSION_MODE).trim();
	return (CLAUDE_PERMISSION_MODES as readonly string[]).includes(raw) ? raw : DEFAULT_PERMISSION_MODE;
}

export async function listClaudeModels(agentDir: string): Promise<Array<{ id: string; name: string }>> {
	const official = [...CLAUDE_CODE_MODELS];
	if (!agentDir) return official;

	const custom = listCustomModelsFromConfig(agentDir, (entry) => {

		const nativeAnthropic = resolveModelProtocol(entry.api, entry.providerId, entry.modelId) === "anthropic-messages";
		return isModelProtocolSupportedByEngine(nativeAnthropic ? "claude" : "claude-gateway", entry, entry.baseUrl);
	});
	const customRows = custom.map((c) => ({
		id: `${c.providerId}/${c.modelId}`,
		name: c.name,
	}));

	return [...official, ...customRows];
}

export async function discoverClaudeSkills(options: {
	cwd: string;
	agentDir: string;
}): Promise<Array<{ name: string; description: string; filePath?: string }>> {
	const skills = discoverDiskSkills({ cwd: options.cwd, agentDir: options.agentDir });
	return skills.map((s) => ({
		name: s.name,
		description: s.description,
		filePath: s.filePath,
	}));
}

export function buildClaudeSpawnEnv(options: { agentDir: string; provider: string | null }): NodeJS.ProcessEnv {
	const spawnEnv: NodeJS.ProcessEnv = {
		...process.env,
		NO_COLOR: "1",
	};
	if (!options.provider) return spawnEnv;

	const cred = options.agentDir
		? resolveProviderCredential(options.agentDir, options.provider)
		: { providerId: options.provider };

	if (cred.baseUrl) {
		spawnEnv.ANTHROPIC_BASE_URL = anthropicBaseUrlFromOpenAi(cred.baseUrl);
	}
	if (cred.apiKey) {
		spawnEnv.ANTHROPIC_API_KEY = cred.apiKey;
	}
	if (cred.headers) {
		for (const [hk, hv] of Object.entries(cred.headers)) {
			if (hk.toLowerCase() === "authorization" && hv) {
				spawnEnv.ANTHROPIC_AUTH_TOKEN = hv.replace(/^Bearer\s+/i, "");
			}
		}
	}

	return spawnEnv;
}

export async function probeClaudeCode(executablePath?: string): Promise<{
	installed: boolean;
	version?: string;
	error?: string;
}> {
	const { available, ...result } = await probeEngineCliVersion("claude", executablePath);
	return { installed: available, ...result };
}

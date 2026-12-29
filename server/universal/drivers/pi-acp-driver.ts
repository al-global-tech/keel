import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { AgentCapabilities, DriverModelInfo } from "../driver-base.js";
import { resolveEngineCliLaunch } from "../../engine-cli.js";
import { CliModelDiscoveryStore, type DiscoveredCliModel } from "../cli-model-discovery.js";
import {
	AcpAgentDriver,
	ensureAcpAdapterLaunch,
	hasAcpAdapterAvailable,
	resolveAcpAdapterLaunch,
	type AcpConnection,
	type AcpInitializeResult,
	type AcpLaunchSpec,
} from "../acp/index.js";

const execFileAsync = promisify(execFile);

export const PI_ACP_PACKAGE = "pi-acp";
const PI_ACP_CANDIDATES = ["pi-acp"] as const;
const PI_ACP_INSTALL_HINT = `npm i -g ${PI_ACP_PACKAGE}`;

const PI_ACP_THINKING_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

export interface PiAcpDriverOptions {

	acpExecutablePath?: string;

	autoInstall?: boolean;

	agentDir?: string;
	dataDir?: string;

	piExecutablePath?: string;
	defaultModel?: string;
	extraArgs?: string[];
}

function adapterOptions(cwd: string, options: PiAcpDriverOptions) {
	return {
		label: "Pi ACP",
		candidates: PI_ACP_CANDIDATES,
		packageNames: [PI_ACP_PACKAGE],
		executablePath: options.acpExecutablePath,
		args: options.extraArgs ?? [],
		cwd,
		installPackage: PI_ACP_PACKAGE,
		autoInstall: options.autoInstall,
		installHint: PI_ACP_INSTALL_HINT,
	};
}

export function hasPiAcpAdapter(options: { executablePath?: string; cwd?: string } = {}): boolean {
	return hasAcpAdapterAvailable({
		label: "Pi ACP",
		candidates: PI_ACP_CANDIDATES,
		packageNames: [PI_ACP_PACKAGE],
		executablePath: options.executablePath,
		cwd: options.cwd,
		installHint: PI_ACP_INSTALL_HINT,
	});
}

export function parsePiListModelsOutput(stdout: string): DiscoveredCliModel[] {
	const models: DiscoveredCliModel[] = [];
	const seen = new Set<string>();
	for (const rawLine of stdout.split(/\r?\n/)) {
		const line = rawLine.replace(/\x1b\[[0-9;]*m/g, "").trimEnd();
		if (!line.trim()) continue;
		if (/^provider\s+model\b/i.test(line)) continue;
		const [provider, model, , , thinking, images] = line.trim().split(/\s{2,}|\t+/);
		if (!provider || !model) continue;
		const id = `${provider}/${model}`;
		if (seen.has(id)) continue;
		seen.add(id);
		models.push({
			id,
			name: id,
			provider,
			reasoning: /^yes$/i.test(thinking ?? ""),
			vision: /^yes$/i.test(images ?? ""),
			contextWindowSource: "unknown",
			discoverySource: "discovered",
		});
	}
	return models;
}

export async function probePiAcp(
	options: { executablePath?: string; cwd?: string } = {},
): Promise<{ available: boolean; version?: string; error?: string }> {
	if (!hasPiAcpAdapter(options)) {
		return { available: false, error: `pi-acp not found (install: ${PI_ACP_INSTALL_HINT})` };
	}
	try {
		const launch = resolveEngineCliLaunch("pi", { cwd: options.cwd });
		const { stdout } = await execFileAsync(launch.file, [...launch.args, "--version"], {
			cwd: options.cwd ?? process.cwd(),
			timeout: 15_000,
		});
		const version = stdout.trim().split(/\r?\n/)[0]?.trim();
		return version ? { available: true, version } : { available: true };
	} catch (error) {
		return { available: false, error: error instanceof Error ? error.message : String(error) };
	}
}

export class PiAcpDriver extends AcpAgentDriver {
	readonly id = "pi-acp";
	readonly name = "Pi ACP";
	readonly capabilities: AgentCapabilities = {

		supportsTreeFork: false,
		supportsHistoryEdit: false,
		supportsToolPromptOverride: false,
		supportsModelSwitch: true,
		supportsThinkingLevels: true,

		supportsAskUser: false,
		nativeAskUser: false,
		supportsSubagents: false,

		mcpTransport: "none",
	};

	private readonly discoveryStore?: CliModelDiscoveryStore;
	private cachedModels: DriverModelInfo[] | null = null;
	private model: string;
	private thinkingLevel = "medium";

	constructor(
		cwd: string,
		private readonly options: PiAcpDriverOptions = {},
	) {
		super(cwd, options);
		if (options.dataDir) this.discoveryStore = new CliModelDiscoveryStore(options.dataDir);
		this.model = options.defaultModel?.trim() || "default";
	}

	protected override get acpLabel(): string {
		return "Pi ACP";
	}

	protected override getMcpServers(): [] {
		return [];
	}

	protected override getCurrentModel(): string {
		return this.model === "default" ? "" : this.model;
	}

	private buildEnv(): Record<string, string | undefined> | undefined {
		const env: Record<string, string | undefined> = {};
		if (this.options.agentDir) env.PI_CODING_AGENT_DIR = this.options.agentDir;
		if (this.options.piExecutablePath) env.PI_ACP_PI_COMMAND = this.options.piExecutablePath;
		return Object.keys(env).length > 0 ? env : undefined;
	}

	protected override resolveLaunch(cwd: string): AcpLaunchSpec {
		const launch = resolveAcpAdapterLaunch(adapterOptions(cwd, this.options));
		const env = this.buildEnv();
		return { file: launch.file, args: launch.args, ...(env ? { env } : {}) };
	}

	protected override async resolveLaunchAsync(cwd: string): Promise<AcpLaunchSpec> {
		const launch = await ensureAcpAdapterLaunch(adapterOptions(cwd, this.options));
		const env = this.buildEnv();
		return { file: launch.file, args: launch.args, ...(env ? { env } : {}) };
	}

	protected override async configureSession(
		connection: AcpConnection,
		sessionId: string,
		_initResult: AcpInitializeResult,
		_sessionResult: Record<string, any>,
	): Promise<void> {
		if (this.model && this.model !== "default") {
			await this.trySetSessionModel(connection, sessionId, this.model);
			await this.trySetConfigOption(connection, sessionId, "model", this.model);
		}
		if (this.thinkingLevel) await this.trySetSessionMode(connection, sessionId, this.thinkingLevel);
	}

	override async setModel(modelId: string): Promise<void> {
		this.model = modelId.replace(/^pi-acp\//, "") || "default";
	}

	override setThinkingLevel(level: string): void {
		const supported = this.getSupportedThinkingLevels();
		this.thinkingLevel = supported.includes(level) ? level : "medium";
	}

	getDefaultThinkingLevel(): string {
		return "medium";
	}

	override getSupportedThinkingLevels(): string[] {
		return [...PI_ACP_THINKING_LEVELS];
	}

	getDiscoveryState() {
		return this.discoveryStore?.getState("pi-acp");
	}

	async listModels(forceRefresh = false): Promise<DriverModelInfo[]> {
		if (!forceRefresh && this.cachedModels) return this.cachedModels;
		let parsed: DiscoveredCliModel[] | null = null;
		let probeError: string | undefined;
		try {
			const launch = resolveEngineCliLaunch("pi", { cwd: this.cwd });
			const { stdout } = await execFileAsync(launch.file, [...launch.args, "--list-models"], {
				cwd: this.cwd,
				timeout: 15_000,
			});
			const rows = parsePiListModelsOutput(stdout);
			if (rows.length > 0) parsed = rows;
		} catch (error) {
			probeError = error instanceof Error ? error.message : String(error);
		}
		let models: DiscoveredCliModel[];
		if (parsed) {
			models = this.discoveryStore ? this.discoveryStore.recordSuccess("pi-acp", parsed).models : parsed;
		} else if (this.discoveryStore) {
			const state = probeError
				? this.discoveryStore.recordFailure("pi-acp", probeError)
				: this.discoveryStore.getState("pi-acp");
			models = state.models;
		} else {
			models = [];
		}
		this.cachedModels = models;
		return models;
	}
}

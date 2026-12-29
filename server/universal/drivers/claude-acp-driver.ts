import type { AgentCapabilities, DriverModelInfo } from "../driver-base.js";
import { ENGINE_CATALOG } from "../../engine-catalog.js";
import {
	AcpAgentDriver,
	ensureAcpAdapterLaunch,
	hasAcpAdapterAvailable,
	resolveAcpAdapterLaunch,
	type AcpClientCapabilities,
	type AcpConnection,
	type AcpInitializeResult,
	type AcpLaunchSpec,
} from "../acp/index.js";
import {
	CLAUDE_CODE_MODELS,
	CLAUDE_MAX_INLINE_IMAGE_BYTES,
	CLAUDE_PERMISSION_MODE_OPTIONS,
	CLAUDE_THINKING_LEVELS,
	buildClaudeSpawnEnv,
	currentClaudePermissionMode,
	discoverClaudeSkills,
	listClaudeModels,
	normalizeClaudeModelId,
	resolveClaudeAgentDir,
	resolveClaudeModelId,
	setClaudePermissionMode,
	splitClaudeModelId,
	type ClaudeCatalogOptions,
} from "./claude-catalog.js";

const CLAUDE_ACP_CANDIDATES = ["claude-agent-acp", "claude-code-acp"] as const;
const CLAUDE_ACP_INSTALL_PACKAGE = ENGINE_CATALOG.claude.acpPackageName;

const CLAUDE_ACP_PACKAGES = [
	CLAUDE_ACP_INSTALL_PACKAGE,

	"@zed-industries/claude-agent-acp",
	"@zed-industries/claude-code-acp",
] as const;
const CLAUDE_ACP_INSTALL_HINT = `npm i -g ${CLAUDE_ACP_INSTALL_PACKAGE}`;

export interface ClaudeAcpDriverOptions extends ClaudeCatalogOptions {

	acpExecutablePath?: string;

	executablePath?: string;

	extraArgs?: string[];

	autoInstall?: boolean;
}

export function hasClaudeAcpAdapter(options: { executablePath?: string; cwd?: string } = {}): boolean {
	return hasAcpAdapterAvailable({
		label: "Claude Code ACP",
		candidates: CLAUDE_ACP_CANDIDATES,
		packageNames: CLAUDE_ACP_PACKAGES,
		executablePath: options.executablePath,
		cwd: options.cwd,
		installHint: CLAUDE_ACP_INSTALL_HINT,
	});
}

export class ClaudeAcpDriver extends AcpAgentDriver {
	readonly id = "claude-code";
	readonly name = "Claude Code";

	readonly engineId = "claude";
	readonly builtinModels = CLAUDE_CODE_MODELS;
	readonly normalizeModelId = normalizeClaudeModelId;
	readonly maxInlineImageBytes = CLAUDE_MAX_INLINE_IMAGE_BYTES;
	readonly capabilities: AgentCapabilities = {
		supportsTreeFork: true,
		supportsHistoryEdit: true,
		supportsToolPromptOverride: false,
		supportsModelSwitch: true,
		supportsThinkingLevels: true,
		supportsAskUser: true,
		nativeAskUser: true,
		supportsSubagents: true,

		mcpTransport: "http",
	};

	private readonly agentDir: string;
	private model: string;
	private thinkingLevel = "medium";

	constructor(
		cwd: string,
		private readonly options: ClaudeAcpDriverOptions = {},
	) {
		super(cwd, options);
		this.agentDir = resolveClaudeAgentDir(options.agentDir);
		this.model = resolveClaudeModelId(options.defaultModel);
	}

	protected override get acpLabel(): string {
		return "Claude ACP";
	}

	protected override getDefaultNativeSlashCommands() {
		return [{ name: "compact", description: "Compact conversation context", input: { hint: "[instructions]" } }];
	}

	protected override getClientCapabilities(): AcpClientCapabilities {
		return { ...super.getClientCapabilities(), session: { compaction: {} } };
	}

	protected override getCurrentModel(): string {
		return this.model.replace(/^claude-code\//, "");
	}

	protected override get contextWindowTrusted(): boolean {
		const current = this.getCurrentModel();
		return CLAUDE_CODE_MODELS.some((m) => m.id === current);
	}

	protected override get acpUsageInputIncludesCache(): boolean {
		return false;
	}

	private adapterOptions(cwd: string) {
		return {
			label: this.acpLabel,
			candidates: CLAUDE_ACP_CANDIDATES,
			packageNames: CLAUDE_ACP_PACKAGES,
			executablePath: this.options.acpExecutablePath ?? this.options.executablePath,
			args: this.options.extraArgs ?? [],
			cwd,
			installPackage: CLAUDE_ACP_INSTALL_PACKAGE,
			autoInstall: this.options.autoInstall,
			installHint: CLAUDE_ACP_INSTALL_HINT,
		};
	}

	private buildEnv(): Record<string, string | undefined> | undefined {
		const { model: targetModel, provider: targetProvider } = splitClaudeModelId(this.model);
		const env: Record<string, string | undefined> = targetProvider
			? { ...buildClaudeSpawnEnv({ agentDir: this.agentDir, provider: targetProvider }) }
			: {};
		if (targetModel && targetModel !== "default") {
			env.ANTHROPIC_MODEL = targetModel;
		}
		return Object.keys(env).length > 0 ? env : undefined;
	}

	protected override resolveLaunch(cwd: string): AcpLaunchSpec {
		const launch = resolveAcpAdapterLaunch(this.adapterOptions(cwd));
		const env = this.buildEnv();
		return { file: launch.file, args: launch.args, ...(env ? { env } : {}) };
	}

	protected override async resolveLaunchAsync(cwd: string): Promise<AcpLaunchSpec> {
		const launch = await ensureAcpAdapterLaunch(this.adapterOptions(cwd));
		const env = this.buildEnv();
		return { file: launch.file, args: launch.args, ...(env ? { env } : {}) };
	}

	protected override async configureSession(
		connection: AcpConnection,
		sessionId: string,
		_initResult: AcpInitializeResult,
		_sessionResult: Record<string, any>,
	): Promise<void> {
		const { model: targetModel } = splitClaudeModelId(this.model);
		if (targetModel && targetModel !== "default") {
			await this.trySetSessionModel(connection, sessionId, targetModel);
			await this.trySetConfigOption(connection, sessionId, "model", targetModel);
		}
		const rawMode = this.currentPermissionMode();
		const mode = rawMode === "manual" ? "default" : rawMode;
		if (mode) {
			await this.trySetSessionMode(connection, sessionId, mode);
		}
		if (this.thinkingLevel) {
			await this.trySetConfigOption(connection, sessionId, "reasoning_effort", this.thinkingLevel);
		}
	}

	override permissionModeOptions(): string[] {
		return CLAUDE_PERMISSION_MODE_OPTIONS;
	}

	override currentPermissionMode(): string {
		return currentClaudePermissionMode();
	}

	override setPermissionMode(mode: string): void {
		setClaudePermissionMode(mode);
	}

	override async setModel(modelId: string): Promise<void> {
		this.model = resolveClaudeModelId(modelId);
	}

	override setThinkingLevel(level: string): void {
		this.thinkingLevel = CLAUDE_THINKING_LEVELS.includes(level) ? level : "medium";
	}

	override getSupportedThinkingLevels(): string[] {
		return [...CLAUDE_THINKING_LEVELS];
	}

	override async listModels(): Promise<DriverModelInfo[]> {
		return listClaudeModels(this.agentDir);
	}

	override async getSkills(): Promise<Array<{ name: string; description: string; filePath?: string }>> {
		return discoverClaudeSkills({ cwd: this.cwd, agentDir: this.agentDir });
	}
}

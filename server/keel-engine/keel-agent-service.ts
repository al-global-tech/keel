import { keelFallbackCapabilities } from "./keel-capabilities.js";
import { hostDelegatePolicy } from "../delegate-bridge.js";
import { hostPlanModePolicy } from "../plan-mode-bridge.js";
import type { ClientStateStore } from "../client-state.js";
import type { BackgroundTaskService } from "../background-task-service.js";
import { EngineSeatService } from "../universal/engine-seat-service.js";
import { KeelAgentDriver, type KeelExternalTool } from "./keel-driver.js";

export class KeelAgentService extends EngineSeatService {
	constructor(opts: {
		cwd: string;
		dataDir: string;
		agentDir?: string;
		stateStore?: ClientStateStore;
		backgroundTasks?: BackgroundTaskService;
		internalMcpUrl?: () => string | null;

		remoteFor?: (cwd: string) => import("./keel-ssh-backend.js").RemoteSshTarget | null;

		sandboxRootFor?: (cwd: string) => string | null;

		approvalDecider?: (
			call: import("../../keel-engine/src/index.js").ToolCallContext,
		) => { readonly action: "allow" | "deny"; readonly reason?: string } | null;
	}) {
		let serviceRef: KeelAgentService | null = null;
		super({
			cwd: opts.cwd,
			dataDir: opts.dataDir,
			agentDir: opts.agentDir,
			stateStore: opts.stateStore,
			backgroundTasks: opts.backgroundTasks,
			internalMcpUrl: opts.internalMcpUrl,
			engine: "keel",
			createDriver: (cwd: string) => {
				const remote = opts.remoteFor?.(cwd) ?? null;
				const sandboxRoot = remote ? null : (opts.sandboxRootFor?.(cwd) ?? null);
				return new KeelAgentDriver(cwd, {
					dataDir: opts.dataDir,
					agentDir: opts.agentDir,
					...(remote ? { remote } : {}),
					...(sandboxRoot ? { sandbox: { root: sandboxRoot } } : {}),
					getExternalTools: (targetCwd) => (serviceRef?.pluginToolsProvider?.(targetCwd) ?? []) as KeelExternalTool[],
					getSettings: () => opts.stateStore?.getSettings("__default__"),

					planModePolicy: hostPlanModePolicy,
					delegateModePolicy: hostDelegatePolicy,
					...(opts.approvalDecider ? { approvalDecider: opts.approvalDecider } : {}),
				});
			},
			capabilities: keelFallbackCapabilities(),
		});
		serviceRef = this;
	}
}

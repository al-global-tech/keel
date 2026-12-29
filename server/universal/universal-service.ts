import { DEFAULT_UNIVERSAL_CAPABILITIES } from "../engine-capabilities.js";
import type { ClientStateStore } from "../client-state.js";
import type { BackgroundTaskService } from "../background-task-service.js";
import type { ToolBridgeEngineId } from "../../shared/protocol.js";
import { MockAgentDriver } from "./drivers/mock-driver.js";
import { EngineSeatService, type DriverFactory } from "./engine-seat-service.js";

export type { DriverFactory } from "./engine-seat-service.js";

export class UniversalAgentService extends EngineSeatService {
	constructor(opts: {
		cwd: string;
		dataDir: string;
		agentDir?: string;
		stateStore?: ClientStateStore;
		driverFactory?: DriverFactory;
		engine?: ToolBridgeEngineId;
		backgroundTasks?: BackgroundTaskService;
		internalMcpUrl?: () => string | null;
		crossEngineDeliver?: (parentId: string, text: string) => Promise<boolean> | boolean;
	}) {
		super({
			cwd: opts.cwd,
			dataDir: opts.dataDir,
			agentDir: opts.agentDir,
			stateStore: opts.stateStore,
			backgroundTasks: opts.backgroundTasks,
			internalMcpUrl: opts.internalMcpUrl,
			...(opts.crossEngineDeliver ? { crossEngineDeliver: opts.crossEngineDeliver } : {}),
			engine: opts.engine ?? "claude",
			createDriver: opts.driverFactory ?? ((cwd: string) => new MockAgentDriver(cwd)),
			capabilities: DEFAULT_UNIVERSAL_CAPABILITIES,
		});
	}
}

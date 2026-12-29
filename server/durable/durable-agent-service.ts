import { DEFAULT_DURABLE_CAPABILITIES } from "../engine-capabilities.js";
import type { ClientStateStore } from "../client-state.js";
import type { BackgroundTaskService } from "../background-task-service.js";
import { DurableAgentDriver } from "./durable-driver.js";
import { EngineSeatService } from "../universal/engine-seat-service.js";

export class DurableAgentService extends EngineSeatService {
	constructor(opts: {
		cwd: string;
		dataDir: string;
		agentDir?: string;
		stateStore?: ClientStateStore;
		backgroundTasks?: BackgroundTaskService;
		internalMcpUrl?: () => string | null;
	}) {
		super({
			cwd: opts.cwd,
			dataDir: opts.dataDir,
			agentDir: opts.agentDir,
			stateStore: opts.stateStore,
			backgroundTasks: opts.backgroundTasks,
			internalMcpUrl: opts.internalMcpUrl,
			engine: "durable",
			createDriver: (cwd: string) => new DurableAgentDriver(cwd, { dataDir: opts.dataDir, agentDir: opts.agentDir }),
			capabilities: DEFAULT_DURABLE_CAPABILITIES,
		});
	}
}

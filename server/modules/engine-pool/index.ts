import type { EngineId } from "../../../shared/protocol.js";
import type { EngineService } from "../../core/runtime/engine-service.js";
import { UniversalAgentService } from "../../universal/universal-service.js";

type UniversalOptions = ConstructorParameters<typeof UniversalAgentService>[0];
type DriverFactory = NonNullable<UniversalOptions["driverFactory"]>;

export interface AcpEnginePool {
	ensure(engine: EngineId, create: () => EngineService): EngineService;

	ensureUniversal(engine: NonNullable<UniversalOptions["engine"]>, driverFactory: DriverFactory): EngineService;
	get(engine: EngineId): EngineService | undefined;
	entries(): Array<[EngineId, EngineService]>;
}

export function createAcpEnginePool(deps: {
	cwd: () => string;
	dataDir: () => string;
	agentDir: () => string;
	stateStore: () => UniversalOptions["stateStore"];
	backgroundTasks: () => UniversalOptions["backgroundTasks"];
	internalMcpUrl: UniversalOptions["internalMcpUrl"];

	crossEngineDeliver?: UniversalOptions["crossEngineDeliver"];
	socketCount: () => number;
	quiesced: () => boolean;
	wireHooks: (service: EngineService) => void;
}): AcpEnginePool {
	const instances = new Map<EngineId, EngineService>();
	const ensure = (engine: EngineId, create: () => EngineService): EngineService => {
		const existing = instances.get(engine);
		if (existing) return existing;
		const service = create();

		for (let i = 0; i < deps.socketCount(); i++) service.noteSocketOpen();
		if (deps.quiesced()) service.quiesce();
		deps.wireHooks(service);
		instances.set(engine, service);
		return service;
	};
	return {
		ensure,
		ensureUniversal: (engine, driverFactory) =>
			ensure(
				engine,
				() =>
					new UniversalAgentService({
						cwd: deps.cwd(),
						dataDir: deps.dataDir(),
						agentDir: deps.agentDir(),
						stateStore: deps.stateStore(),
						engine,
						backgroundTasks: deps.backgroundTasks(),
						internalMcpUrl: deps.internalMcpUrl,
						...(deps.crossEngineDeliver ? { crossEngineDeliver: deps.crossEngineDeliver } : {}),
						driverFactory,
					}),
			),
		get: (engine) => instances.get(engine),
		entries: () => [...instances.entries()],
	};
}

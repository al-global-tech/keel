import { BackgroundRows, resolveCleanupThresholdMs } from "./bg-servers.js";
import type { BackgroundPanelTasks } from "./background-task-service.js";
import type { BgServer, ServerMessage } from "../shared/protocol.js";

export interface BackgroundPanelOptions {
	clientId: string;

	tasks: BackgroundPanelTasks;
	emit(msg: ServerMessage): void;
	flushSnapshot(): void;
	isDisposed(): boolean;

	cleanupMinutes(): number;

	pluginTasks?(): BgServer[];
}

export interface BackgroundPanel {

	push(): void;

	killAll(): Promise<string[]>;

	clean(minutesOverride?: number): Promise<string[]>;
	stop(): void;
}

export function createBackgroundPanel(options: BackgroundPanelOptions): BackgroundPanel {
	const { clientId, tasks } = options;
	const rows = new BackgroundRows({
		emit: (msg) => options.emit(msg),
		flushSnapshot: () => options.flushSnapshot(),
		isDisposed: () => options.isDisposed(),
		...(options.pluginTasks ? { pluginTasks: () => options.pluginTasks?.() ?? [] } : {}),

		jobs: () => tasks.rows(clientId),
		killAllJobs: () => tasks.killAllJobs(clientId),
		pruneFinishedJobs: (thresholdMs) => tasks.pruneFinishedJobs(clientId, thresholdMs),

		cleanupMinutes: () => (options.isDisposed() ? 0 : options.cleanupMinutes()),
	});

	rows.start();
	return {
		push: () => rows.push(),
		killAll: () => rows.killAll(),
		clean: (minutesOverride) =>
			rows.cleanup(resolveCleanupThresholdMs(minutesOverride, options.cleanupMinutes()), { manual: true }),
		stop: () => rows.stop(),
	};
}

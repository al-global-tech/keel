import type { BackgroundExecutorRegistry } from "../../background-executors.js";
import type { CanvasTriggerPoller } from "../../canvas/canvas-trigger-poller.js";
import type { PluginManager } from "../../plugins.js";
import { resolveConfigEnv } from "../../server-config.js";
import { schedulerHealth, type SchedulerStore } from "../../scheduler-tasks.js";

export interface BackgroundBootDeps {
	backgroundExecutors: BackgroundExecutorRegistry;
	scheduler: SchedulerStore;
	pluginMgr: PluginManager;
	canvasTriggerPoller: CanvasTriggerPoller;
}

export function registerBootExecutors(deps: BackgroundBootDeps): void {
	const { backgroundExecutors, scheduler, pluginMgr, canvasTriggerPoller } = deps;

	const bootLang = (): string => resolveConfigEnv("locale", "KEEL_LOCALE")?.trim() || "zh";

	backgroundExecutors.register({
		id: "scheduler",
		kind: "boot",
		start: () => {
			scheduler.start();
		},

		health: () => schedulerHealth(scheduler.list(), Date.now(), scheduler.runtimeState()),
	});
	backgroundExecutors.register({
		id: "plugins:always-on",
		kind: "boot",

		restart: "on-failure",
		start: async () => {
			const plugins = await pluginMgr.rescanAlwaysOn(bootLang);
			const alwaysOn = plugins.filter((p) => p.alwaysOn === true);
			const failed = alwaysOn.filter((p) => p.error);
			if (failed.length > 0) {
				throw new Error(
					`${failed.length}/${alwaysOn.length} alwaysOn plugin(s) failed: ${failed.map((p) => p.id).join(", ")}`,
				);
			}
		},
		health: () => {
			const loaded = pluginMgr.alwaysOnSnapshot();
			const broken = loaded.filter((p) => !p.active);

			const delivery = pluginMgr.deliveryStats();
			const deadLetters = delivery.totalDead;
			return {
				ok: broken.length === 0,
				detail:
					broken.length > 0
						? `${broken.length}/${loaded.length} alwaysOn plugin(s) not active: ${broken.map((p) => p.id).join(", ")}`
						: `${loaded.length} alwaysOn plugin(s) active; outbox queued ${delivery.totalQueued}, dead letters ${deadLetters}`,
				stats: {
					active: loaded.length - broken.length,
					total: loaded.length,
					ids: loaded.map((p) => p.id),
					outbox: delivery.plugins,
					outboxQueued: delivery.totalQueued,
					deadLetters,
				},
			};
		},
	});
	backgroundExecutors.register({
		id: "canvas-triggers",
		kind: "boot",
		start: () => {
			canvasTriggerPoller.start();
		},
		stop: () => {
			canvasTriggerPoller.stop();
		},
		health: () => canvasTriggerPoller.health(),
	});
}

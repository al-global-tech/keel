import type { WebSocketServer } from "ws";
import type { EngineId } from "../../../shared/protocol.js";
import { validateScheduledCanvas } from "../../canvas/canvas-scheduled-task.js";
import type { CanvasOrchestrator } from "../../canvas/canvas-orchestrator.js";
import type { EngineHolder } from "../../engine-owner-route.js";
import type { EngineService } from "../../engine-service.js";
import type { NotificationService, NotificationSnapshot } from "../../notifications.js";
import { createSchedulerExecutor, type SchedulerWakeEngine } from "../../scheduler-executor.js";
import { SchedulerStore } from "../../scheduler-tasks.js";
import { createClientPush } from "../client-push/index.js";

export interface SchedulerRuntimeDeps {
	wss: WebSocketServer;
	dataDir: string;
	maxBackpressureBytes: number;
	ensureEngine: (engine: EngineId) => EngineService;
	engineHolders: () => EngineHolder[];
	canvas: CanvasOrchestrator;
	getPiServiceInstance: () => EngineService | null;
	notificationService: NotificationService;

	lang?: () => string;
}

export function createSchedulerRuntime(deps: SchedulerRuntimeDeps): {
	scheduler: SchedulerStore;
	clientPush: ReturnType<typeof createClientPush>;
	pushSchedulerTasks: () => void;
	pushNotifications: (snap: NotificationSnapshot) => void;
	pushNoticeToAll: (level: "info" | "warning" | "error", text: string, textEn: string) => void;
} {
	const {
		wss,
		dataDir,
		maxBackpressureBytes,
		ensureEngine,
		engineHolders,
		canvas,
		getPiServiceInstance,
		notificationService,
		lang,
	} = deps;

	const scheduler = new SchedulerStore(dataDir, {
		validateTask: (task) => validateScheduledCanvas(dataDir, task),

		executor: createSchedulerExecutor({
			dataDir,
			canvas,
			store: () => scheduler,
			engines: () => engineHolders(),
			ensureEngine: (engine) =>
				ensureEngine(engine as Parameters<typeof ensureEngine>[0]) as unknown as SchedulerWakeEngine,
			notice: (level, text, textEn) => pushNoticeToAll(level, text, textEn ?? text),
			publish: (notification) => {
				notificationService.push(notification);
			},
			...(lang ? { lang } : {}),
		}),
		...(lang ? { lang } : {}),
		onChange: () => pushSchedulerTasks(),
		notify: (level, text, textEn) => pushNoticeToAll(level, text, textEn ?? text),
		onTaskRemoved: (taskId) => {
			const svc = getPiServiceInstance() as unknown as { releaseSchedulerClient?: (id: string) => void } | null;
			try {
				svc?.releaseSchedulerClient?.(taskId);
			} catch {}
		},
	});
	const clientPush = createClientPush({ clients: () => wss.clients, maxBytes: maxBackpressureBytes });
	function pushSchedulerTasks(): void {
		try {
			clientPush.schedulerTasks(scheduler.list());
		} catch {}
	}
	function pushNotifications(snap: NotificationSnapshot): void {
		clientPush.notifications(snap);
	}
	notificationService.subscribe(pushNotifications);

	function pushNoticeToAll(level: "info" | "warning" | "error", text: string, textEn: string): void {
		clientPush.notice(level, text, textEn);
	}

	return { scheduler, clientPush, pushSchedulerTasks, pushNotifications, pushNoticeToAll };
}

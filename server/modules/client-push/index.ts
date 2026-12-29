import { WebSocket } from "ws";

export interface PushClient {
	readyState: number;
	bufferedAmount: number;
	send(data: string): void;
}

export interface ClientPush {
	notice(level: "info" | "warning" | "error", text: string, textEn: string): void;
	notifications(snap: { items: unknown[]; unreadCount: number }): void;
	schedulerTasks(tasks: unknown[]): void;
}

export function createClientPush(deps: { clients: () => Iterable<PushClient>; maxBytes: number }): ClientPush {
	function broadcast(payload: string): void {
		for (const client of deps.clients()) {

			if (client.readyState !== WebSocket.OPEN) continue;

			if (client.bufferedAmount > deps.maxBytes) continue;
			try {
				client.send(payload);
			} catch {}
		}
	}
	return {
		notice(level, text, textEn) {
			broadcast(JSON.stringify({ type: "notice", level, text, textEn }));
		},
		notifications(snap) {
			broadcast(JSON.stringify({ type: "notifications", items: snap.items, unreadCount: snap.unreadCount }));
		},
		schedulerTasks(tasks) {
			broadcast(JSON.stringify({ type: "scheduler_tasks", tasks }));
		},
	};
}

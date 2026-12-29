import { WebSocket, type WebSocketServer } from "ws";
import type { ServerMessage } from "../../../shared/protocol.js";
import { createHostMetricsSampler } from "../../host-metrics.js";
import type { TrackedWebSocket } from "./index.js";

export function trackSocketLiveness(ws: TrackedWebSocket): void {
	ws.isAlive = true;
	ws.missedPings = 0;
	ws.on("pong", () => {
		ws.isAlive = true;
		ws.missedPings = 0;
		if (typeof ws.pingSentAt === "number") {
			ws.latencyMs = Math.max(0, Math.round(performance.now() - ws.pingSentAt));
		}
	});
	ws.pingSentAt = performance.now();
	try {
		ws.ping();
	} catch {}
}

export function startHeartbeat(wss: WebSocketServer, maxBackpressureBytes: number): NodeJS.Timeout {
	const HEARTBEAT_INTERVAL_MS = 2_000;
	const sampleHostMetrics = createHostMetricsSampler();

	const timer = setInterval(() => {
		let message: ServerMessage = { type: "heartbeat" };
		try {
			message = { type: "heartbeat", hostMetrics: sampleHostMetrics() };
		} catch {}

		if (wss.clients.size > 0) {
			const payload = JSON.stringify(message);
			for (const ws of wss.clients) {
				if (ws.readyState !== WebSocket.OPEN) continue;
				const tracked = ws as TrackedWebSocket;

				if (tracked.isAlive === false) {
					tracked.missedPings = (tracked.missedPings || 0) + 1;
					if (tracked.missedPings >= 3) {
						try {
							ws.terminate?.();
						} catch {}
						continue;
					}
				} else {
					tracked.missedPings = 0;
				}
				const prevLatencyMs = tracked.latencyMs;
				tracked.isAlive = false;
				tracked.pingSentAt = performance.now();
				try {
					ws.ping();
				} catch {
					try {
						ws.terminate?.();
					} catch {}
					continue;
				}

				if (ws.bufferedAmount <= maxBackpressureBytes) {
					try {
						if (typeof prevLatencyMs === "number" && Number.isFinite(prevLatencyMs)) {
							ws.send(JSON.stringify({ ...message, latencyMs: prevLatencyMs }));
						} else {
							ws.send(payload);
						}
					} catch {}
				}
			}
		}
	}, HEARTBEAT_INTERVAL_MS);
	timer.unref?.();
	return timer;
}

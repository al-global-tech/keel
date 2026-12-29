import type { SessionUsageSnapshot, TurnEvent } from "../../keel-engine/src/index.js";
import type { AgentEventSink } from "../universal/driver-base.js";

interface SinkSource {
	readonly meter: {
		subscribe(cb: (snap: SessionUsageSnapshot) => void): () => void;
		getSnapshot(): SessionUsageSnapshot;
	};
	subscribe(cb: (ev: TurnEvent) => void): () => void;
}

function textOf(ev: Extract<TurnEvent, { type: "tool_exec_end" }>): string {
	return ev.result.content
		.map((b) => (b.type === "text" ? b.text : ""))
		.filter(Boolean)
		.join("\n");
}

export function bridgeSessionToSink(source: SinkSource, sink: AgentEventSink): () => void {
	const unsubMeter = source.meter.subscribe((snap) => {
		if (snap.contextTokens !== null) {
			sink.onUsageUpdate?.({ contextTokens: snap.contextTokens, contextWindow: snap.contextWindow });
		}
	});
	const initial = source.meter.getSnapshot();
	if (initial.contextTokens !== null) {
		sink.onUsageUpdate?.({ contextTokens: initial.contextTokens, contextWindow: initial.contextWindow });
	}

	const unsub = source.subscribe((ev) => {
		switch (ev.type) {
			case "text_delta":
				sink.onTextDelta(ev.delta);
				break;
			case "thinking_delta":
				sink.onThinkingDelta(ev.delta);
				break;
			case "tool_exec_start":
				sink.onToolStart(ev.callId, ev.name, ev.args);
				break;
			case "tool_exec_end": {
				const text = textOf(ev);
				sink.onToolEnd(ev.callId, ev.result.isError ? { error: text } : { output: text });
				break;
			}
			case "model_retry":
				sink.onRetry?.({
					attempt: ev.attempt,
					maxRetries: ev.maxRetries,
					delayMs: ev.delayMs,
					errorMessage: ev.errorMessage,
				});
				break;
			default:
				break;
		}
	});

	return () => {
		unsub();
		unsubMeter();
	};
}

import type { AgentSubagentSink, AgentEventSink } from "../universal/driver-base.js";
import type { SubagentLifecycleCallbacks } from "../../keel-engine/src/index.js";

export interface SubagentSinkBridgeOptions {

	readonly sink: () => AgentEventSink | null;

	readonly cwd: () => string;
}

export class SubagentSinkBridge {
	private readonly children = new Map<string, AgentSubagentSink>();
	private readonly options: SubagentSinkBridgeOptions;

	constructor(options: SubagentSinkBridgeOptions) {
		this.options = options;
	}

	get size(): number {
		return this.children.size;
	}

	callbacks(parentSessionId: () => string): SubagentLifecycleCallbacks {
		return {
			onStart: (info) => {
				const childSink = this.options.sink()?.onSubagentSpawned?.({
					sessionId: info.sessionId,
					parentSessionId: info.parentSessionId,
					title: info.title,
					description: info.task,
					cwd: this.options.cwd(),
					state: { state: "running" },
				});
				if (childSink) this.children.set(info.sessionId, childSink);
			},
			onEvent: (sessionId, event) => {
				const childSink = this.children.get(sessionId);
				if (!childSink) return;
				if (event.type === "text_delta") childSink.onTextDelta(event.delta);
				else if (event.type === "thinking_delta") childSink.onThinkingDelta(event.delta);
				else if (event.type === "tool_exec_start") childSink.onToolStart(event.callId, event.name, event.args);
				else if (event.type === "tool_exec_end") {
					const text = event.result.content
						.map((block) => (block.type === "text" ? block.text : ""))
						.filter(Boolean)
						.join("\n");
					childSink.onToolEnd(event.callId, event.result.isError ? { error: text } : { output: text });
				}
			},
			onEnd: (info) => {
				const childSink = this.children.get(info.sessionId);
				if (!childSink) return;
				childSink.onState({
					sessionId: info.sessionId,
					parentSessionId: parentSessionId(),
					state: { state: info.ok ? "completed" : "failed" },
				});
				this.children.delete(info.sessionId);
			},
		};
	}

	clear(): void {
		this.children.clear();
	}
}

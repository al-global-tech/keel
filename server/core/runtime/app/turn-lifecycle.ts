import type { ClockPort } from "../contracts/ports.js";
import type { TurnEvents } from "../contracts/session.js";
import type { HostTurnContext } from "../contracts/host-tools.js";
import type { Conversation, ConversationRegistry } from "../kernel/conversation/index.js";
import { normalizePathKey } from "../projects-schema.js";
import { TurnRunner } from "../domains/turns/index.js";

export interface ClientTurnLifecycleOptions {
	clock: ClockPort;
	registry: ConversationRegistry<Conversation>;
	events?: TurnEvents;
	isDisposed(): boolean;
	refreshSessions(cwd: string): Promise<void>;

	turnContextFor?(conversationId: string): HostTurnContext | undefined;
}

export class ClientTurnLifecycle {
	readonly runner: TurnRunner;
	private readonly requestedSessionProjects = new Set<string>();
	private readonly sessionPushTimers = new Map<string, () => void>();

	constructor(private readonly options: ClientTurnLifecycleOptions) {
		this.runner = new TurnRunner({
			clock: options.clock,
			...(options.turnContextFor ? { turnContextFor: options.turnContextFor } : {}),
			events: {
				...options.events,
				onStreamingChanged: (conversationId, streaming, at) => {

					if (!streaming) {
						const conv = options.registry.get(conversationId);
						if (conv) this.scheduleSessionsPush(conv.meta.cwd);
					}
					options.events?.onStreamingChanged?.(conversationId, streaming, at);
				},
			},
		});
	}

	noteSessionsRequested(cwd: string): void {
		if (cwd) this.requestedSessionProjects.add(normalizePathKey(cwd));
	}

	private scheduleSessionsPush(cwd: string): void {
		if (this.options.isDisposed() || !cwd) return;
		const key = normalizePathKey(cwd);
		if (!this.requestedSessionProjects.has(key)) return;
		const pending = this.sessionPushTimers.get(key);
		if (pending) pending();
		else this.pushSessionsAfterTurn(cwd);
		const cancel = this.options.clock.after(600, () => {
			this.sessionPushTimers.delete(key);
			if (!this.options.isDisposed() && this.requestedSessionProjects.has(key)) this.pushSessionsAfterTurn(cwd);
		});
		this.sessionPushTimers.set(key, cancel);
	}

	private pushSessionsAfterTurn(cwd: string): void {
		if (this.options.isDisposed()) return;
		void this.options.refreshSessions(cwd).catch(() => {});
	}

	dispose(): void {
		for (const cancel of this.sessionPushTimers.values()) cancel();
		this.sessionPushTimers.clear();
		this.requestedSessionProjects.clear();
	}
}

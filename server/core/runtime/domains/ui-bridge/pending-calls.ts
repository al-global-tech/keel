import type { ClockPort } from "../../contracts/ports.js";
import type { UiBridgeCallResult } from "../../contracts/ui-bridge.js";

export interface PendingCallTableOptions {

	prefix: string;

	clock: ClockPort;

	timeoutError(timeoutMs: number): string;
}

export interface PendingCallInput {

	timeoutMs: number;

	conversationId?: string;
	resolve(result: UiBridgeCallResult): void;
}

interface PendingCall {
	conversationId?: string;
	timeoutMs: number;

	deadline: number;
	resolve(result: UiBridgeCallResult): void;
	cancelTimer(): void;
}

export class PendingCallTable {
	private seq = 0;
	private readonly entries = new Map<string, PendingCall>();

	constructor(private readonly options: PendingCallTableOptions) {}

	arm(input: PendingCallInput): string {
		const id = `${this.options.prefix}${++this.seq}`;
		const cancelTimer = this.options.clock.after(input.timeoutMs, () => {
			this.settle(id, { ok: false, error: this.options.timeoutError(input.timeoutMs) });
		});
		this.entries.set(id, {
			...(input.conversationId === undefined ? {} : { conversationId: input.conversationId }),
			timeoutMs: input.timeoutMs,
			deadline: this.options.clock.now() + input.timeoutMs,
			resolve: input.resolve,
			cancelTimer,
		});
		return id;
	}

	settle(id: string, result: UiBridgeCallResult): boolean {
		const entry = this.entries.get(id);
		if (!entry) return false;
		this.entries.delete(id);
		entry.cancelTimer();
		try {
			entry.resolve(result);
		} catch {

		}
		return true;
	}

	settleForConversation(conversationId: string, error: string): number {
		let settled = 0;
		for (const [id, entry] of this.entries) {
			if (entry.conversationId !== conversationId) continue;
			if (this.settle(id, { ok: false, error })) settled += 1;
		}
		return settled;
	}

	settleAll(error: string): number {
		let settled = 0;
		for (const id of this.ids()) {
			if (this.settle(id, { ok: false, error })) settled += 1;
		}
		return settled;
	}

	conversationOf(id: string): string | undefined {
		return this.entries.get(id)?.conversationId;
	}

	timeoutOf(id: string): number | undefined {
		return this.entries.get(id)?.timeoutMs;
	}

	deadlineOf(id: string): number | undefined {
		return this.entries.get(id)?.deadline;
	}

	has(id: string): boolean {
		return this.entries.has(id);
	}

	size(): number {
		return this.entries.size;
	}

	ids(): readonly string[] {
		return [...this.entries.keys()];
	}
}

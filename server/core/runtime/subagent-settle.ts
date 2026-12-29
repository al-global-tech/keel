export type SettleWakeReason = "changed" | "timeout" | "aborted";

export interface SettleWaitOptions {

	timeoutMs: number;
	signal?: AbortSignal;
}

interface SettleWaiter {
	fire(reason: SettleWakeReason): void;
}

export class SubagentSettleRegistry {
	private readonly perId = new Map<string, Set<SettleWaiter>>();
	private readonly global = new Set<SettleWaiter>();

	get waiting(): number {
		return this.global.size;
	}

	notify(id: string): void {
		if (!id) return;
		const set = this.perId.get(id);
		if (!set || set.size === 0) return;
		for (const waiter of [...set]) waiter.fire("changed");
	}

	notifyAll(): void {
		for (const waiter of [...this.global]) waiter.fire("changed");
	}

	shutdown(): void {
		for (const waiter of [...this.global]) waiter.fire("aborted");
		this.perId.clear();
		this.global.clear();
	}

	waitFor(ids: Iterable<string>, opts: SettleWaitOptions): Promise<SettleWakeReason> {
		const unique = [...new Set(ids)].filter((id): id is string => typeof id === "string" && id.length > 0);
		const timeoutMs = Number.isFinite(opts.timeoutMs) ? Math.max(0, Math.floor(opts.timeoutMs)) : 0;
		if (opts.signal?.aborted) return Promise.resolve("aborted");
		if (timeoutMs === 0) return Promise.resolve("timeout");

		return new Promise<SettleWakeReason>((resolve) => {
			let done = false;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const finish = (reason: SettleWakeReason): void => {
				if (done) return;
				done = true;
				if (timer) clearTimeout(timer);
				this.global.delete(waiter);
				for (const id of unique) {
					const set = this.perId.get(id);
					if (!set) continue;
					set.delete(waiter);
					if (set.size === 0) this.perId.delete(id);
				}
				opts.signal?.removeEventListener("abort", onAbort);
				resolve(reason);
			};
			const onAbort = (): void => finish("aborted");
			const waiter: SettleWaiter = { fire: (reason) => finish(reason) };
			timer = setTimeout(() => finish("timeout"), timeoutMs);
			timer.unref?.();
			this.global.add(waiter);
			for (const id of unique) {
				const set = this.perId.get(id) ?? new Set<SettleWaiter>();
				set.add(waiter);
				this.perId.set(id, set);
			}
			opts.signal?.addEventListener("abort", onAbort, { once: true });
		});
	}
}

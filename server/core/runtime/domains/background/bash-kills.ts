import type { BashAbortHandle, BashAbortRegistry } from "../../contracts/background.js";

export class BashKills implements BashAbortRegistry {
	private readonly table = new Map<string, Set<AbortController>>();

	register(conversationId: string | undefined): BashAbortHandle | undefined {
		const key = conversationId?.trim();
		if (!key) return undefined;
		const controller = new AbortController();
		const bucket = this.table.get(key) ?? new Set<AbortController>();
		bucket.add(controller);
		this.table.set(key, bucket);
		let released = false;
		return {
			signal: controller.signal,
			release: () => {

				if (released) return;
				released = true;
				bucket.delete(controller);
				if (bucket.size === 0 && this.table.get(key) === bucket) this.table.delete(key);
			},
		};
	}

	running(conversationId: string | undefined): number {
		const key = conversationId?.trim();
		return key ? (this.table.get(key)?.size ?? 0) : 0;
	}

	abort(conversationId: string | undefined): number {
		const key = conversationId?.trim();
		const bucket = key ? this.table.get(key) : undefined;
		if (!bucket || bucket.size === 0) return 0;

		const controllers = [...bucket];
		for (const controller of controllers) controller.abort();
		return controllers.length;
	}

	abortAll(): number {
		let count = 0;

		const buckets = Array.from(this.table.values());
		for (const bucket of buckets) {
			for (const controller of Array.from(bucket)) {
				count++;
				controller.abort();
			}
		}
		this.table.clear();
		return count;
	}
}

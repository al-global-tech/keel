import type { UiOverlaySink, UiOverlaySurface } from "../../contracts/ui-bridge.js";

export class UiOverlayTable implements UiOverlaySurface {
	private seq = 0;
	private readonly sinks = new Map<number, UiOverlaySink>();

	register(sink: UiOverlaySink): number {
		const id = ++this.seq;
		this.sinks.set(id, sink);
		return id;
	}

	remove(id: number): boolean {
		return this.sinks.delete(id);
	}

	input(id: number, data: string): void {
		this.sinks.get(id)?.feedInput(data);
	}

	resize(id: number, cols: number, rows: number): void {
		this.sinks.get(id)?.resize(cols, rows);
	}

	cancel(id: number): void {
		const sink = this.sinks.get(id);
		if (!sink) return;
		this.sinks.delete(id);
		sink.cancel();
	}

	cancelAll(): number {
		const ids = [...this.sinks.keys()];
		for (const id of ids) this.cancel(id);
		return ids.length;
	}

	size(): number {
		return this.sinks.size;
	}

	has(id: number): boolean {
		return this.sinks.has(id);
	}
}

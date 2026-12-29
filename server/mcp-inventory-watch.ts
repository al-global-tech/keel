import { watch } from "node:fs";
import { dirname } from "node:path";

const DEFAULT_DEBOUNCE_MS = 600;

export type McpInventoryWatchFn = (
	dir: string,
	options: { persistent: boolean },
	listener: (eventType: string, filename: string | Buffer | null) => void,
) => { on(event: "error", listener: () => void): unknown; close(): void };

export interface McpInventoryWatchOptions {

	paths: () => { globalPath: string; projectPath: string };
	isDisposed: () => boolean;

	notify: () => void;
	debounceMs?: number;
	watchFn?: McpInventoryWatchFn;
}

export class McpInventoryWatch {
	private watchers: { on(event: "error", listener: () => void): unknown; close(): void }[] = [];
	private key: string | null = null;
	private timer: ReturnType<typeof setTimeout> | null = null;

	constructor(private readonly options: McpInventoryWatchOptions) {}

	watch(): void {
		try {
			const { globalPath, projectPath } = this.options.paths();
			const key = `${globalPath}\n${projectPath}`;
			if (this.key === key && this.watchers.length > 0) return;
			this.close();
			this.key = key;
			const dirs = new Set<string>();
			try {
				dirs.add(dirname(globalPath));
			} catch {}
			try {
				dirs.add(dirname(projectPath));
			} catch {}
			const watchFn = this.options.watchFn ?? watch;
			for (const dir of dirs) {
				try {
					const watcher = watchFn(dir, { persistent: false }, (_event, filename) => {
						if (typeof filename === "string" && filename !== "mcp.json") return;
						if (this.options.isDisposed() || this.timer) return;
						this.timer = setTimeout(() => {
							this.timer = null;
							if (!this.options.isDisposed()) this.options.notify();
						}, this.options.debounceMs ?? DEFAULT_DEBOUNCE_MS);
					});
					watcher.on("error", () => this.close());
					this.watchers.push(watcher);
				} catch {}
			}
		} catch {
			this.close();
		}
	}

	close(): void {
		for (const watcher of this.watchers) {
			try {
				watcher.close();
			} catch {}
		}
		this.watchers = [];
		this.key = null;
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = null;
		}
	}
}

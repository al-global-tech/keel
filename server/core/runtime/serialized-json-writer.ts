import { writeAtomic } from "./atomic-file.js";

export interface SerializedJsonWriter {

	write(data: unknown): void;

	writeNow(data: unknown): Promise<void>;

	flush(): Promise<void>;

	lastError(): unknown;
}

export function createSerializedJsonWriter(
	file: string,
	options: { indent?: number | string; label?: string; mode?: number; fsync?: boolean } = {},
): SerializedJsonWriter {
	const label = options.label ?? file;
	let chain: Promise<unknown> = Promise.resolve();
	let lastError: unknown;

	const enqueue = (snapshot: string): Promise<void> => {

		const run = chain.then(async () => {
			try {
				await writeAtomic(file, snapshot, { mode: options.mode, fsync: options.fsync });
				lastError = undefined;
			} catch (error) {
				lastError = error;
				throw error;
			}
		});
		chain = run.catch(() => undefined);
		return run;
	};

	return {
		write(data: unknown): void {

			const snapshot = JSON.stringify(data, null, options.indent ?? 2) + "\n";
			void enqueue(snapshot).catch((error: unknown) => {
				console.error(`[storage] ${label} 写入失败（已排队，后续写入继续尝试）：`, error);
			});
		},
		async writeNow(data: unknown): Promise<void> {
			const snapshot = JSON.stringify(data, null, options.indent ?? 2) + "\n";
			await enqueue(snapshot);
		},
		async flush(): Promise<void> {
			await chain;
		},
		lastError(): unknown {
			return lastError;
		},
	};
}

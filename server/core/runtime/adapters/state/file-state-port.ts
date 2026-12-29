import { resolve } from "node:path";
import type { StatePort } from "../../contracts/ports.js";
import { openVersionedDoc, type DocState } from "../../versioned-doc.js";

const DOC_VERSION = 1;

export interface FileStatePortOptions {
	file: string;
	namespace: string;
}

export interface FileStateSnapshot {
	state: DocState;
	keys: string[];
}

export interface FileStatePort extends StatePort {

	close(): void;

	flush(): Promise<void>;

	snapshot(): FileStateSnapshot;
}

type Entries = Record<string, unknown>;

function isEntryMap(value: unknown): value is Entries {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

const fileChains = new Map<string, Promise<void>>();

function enqueueWrite(file: string, task: () => Promise<void>): Promise<void> {
	const key = resolve(file);
	const previous = fileChains.get(key) ?? Promise.resolve();
	const result = previous.then(task);
	const tail = result.then(
		() => undefined,
		() => undefined,
	);
	fileChains.set(key, tail);
	void tail.then(() => {
		if (fileChains.get(key) === tail) fileChains.delete(key);
	});
	return result;
}

export function createFileStatePort(options: FileStatePortOptions): FileStatePort {
	const { file, namespace } = options;
	const prefix = `${namespace}:`;
	const doc = openVersionedDoc<Entries>({
		file,
		label: `core-state(${namespace})`,
		versions: [DOC_VERSION],
		parse: (value) => (isEntryMap(value.entries) ? { ...value.entries } : null),
		serialize: (entries) => ({ entries }),
		empty: () => ({}),
	});

	const entries = new Map<string, unknown>();
	for (const [fullKey, value] of Object.entries(doc.read())) {
		if (fullKey.startsWith(prefix)) entries.set(fullKey.slice(prefix.length), value);
	}

	let chain: Promise<void> = Promise.resolve();
	let failure: { error: unknown } | null = null;
	let closed = false;

	const persist = (): Promise<void> =>
		enqueueWrite(file, async () => {
			const disk = doc.assertWritable();
			const next: Entries = {};
			for (const [fullKey, value] of Object.entries(disk)) {
				if (!fullKey.startsWith(prefix)) next[fullKey] = value;
			}
			for (const [key, value] of entries) next[`${prefix}${key}`] = value;
			await doc.write(next);
		});

	function read(key: string): unknown {
		return entries.get(key);
	}

	function write(key: string, value: unknown): void {
		if (closed) throw new Error(`state port 已关闭（${namespace}），拒绝写入`);

		doc.assertWritable();
		if (value === undefined) entries.delete(key);
		else entries.set(key, value);
		const accepted = persist().then(
			() => undefined,
			(error: unknown) => {
				failure ??= { error };
			},
		);
		chain = chain.then(() => accepted);
	}

	async function flush(): Promise<void> {
		await chain;
		if (!failure) return;
		const { error } = failure;
		failure = null;
		throw error;
	}

	function close(): void {
		closed = true;
	}

	function snapshot(): FileStateSnapshot {
		doc.read();
		return { state: doc.state, keys: [...entries.keys()].sort() };
	}

	return { read, write, close, flush, snapshot };
}

import type { FilePort, FileStat } from "../ports.js";

interface Entry {
	content: string;
	mtimeMs: number;
}

export interface MemoryFiles extends FilePort {

	text(path: string): string | undefined;

	paths(): string[];
}

export function createMemoryFiles(): MemoryFiles {
	const rows = new Map<string, Entry>();
	let clock = 1;

	return {
		async stat(path): Promise<FileStat | null> {
			const entry = rows.get(path);
			return entry ? { size: Buffer.byteLength(entry.content), mtimeMs: entry.mtimeMs } : null;
		},

		async *readLines(path) {
			const entry = rows.get(path);
			if (!entry) return;
			for (const line of entry.content.split("\n")) yield line;
		},

		async readFile(path) {
			const entry = rows.get(path);
			if (!entry) throw new Error(`ENOENT: ${path}`);
			return entry.content;
		},

		async writeFile(path, data) {
			rows.set(path, { content: data, mtimeMs: (clock += 1) });
		},

		async uniqTmp(path) {
			return `${path}.${(clock += 1).toString(16)}.tmp`;
		},

		async rename(from, to) {
			const entry = rows.get(from);
			if (!entry) throw new Error(`ENOENT: ${from}`);
			rows.delete(from);
			rows.set(to, { ...entry, mtimeMs: (clock += 1) });
		},

		async rm(path) {
			rows.delete(path);
		},

		async mkdirp() {

		},

		async listDir(path) {
			const prefix = `${path.replace(/\/+$/, "")}/`;
			const names = new Map<string, boolean>();
			for (const key of rows.keys()) {
				if (!key.startsWith(prefix)) continue;
				const rest = key.slice(prefix.length);
				const slash = rest.indexOf("/");
				if (slash === -1) names.set(rest, false);
				else names.set(rest.slice(0, slash), true);
			}
			return [...names].map(([name, dir]) => ({ name, isDir: dir }));
		},

		text(path) {
			return rows.get(path)?.content;
		},

		paths() {
			return [...rows.keys()];
		},
	};
}

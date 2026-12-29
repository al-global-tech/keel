import { join } from "node:path";
import { openVersionedDoc } from "../core/runtime/versioned-doc.js";
import { memoryBaseDir, normalizeMemoryDocPath, normalizeMemoryFolderPath } from "./paths.js";

export const MEMORY_ALIAS_MAX_CHARS = 64;

export type MemoryAliasKind = "doc" | "folder";

export interface MemoryAliasDoc {
	version: 1;
	updatedAt: number;

	aliases: Record<string, string>;
}

export interface MemoryAliasSetInput {
	kind: MemoryAliasKind;

	path: string;

	alias: string;
}

export type MemoryAliasMap = Record<string, string>;

export function memoryAliasesPath(dataDir: string): string {
	return join(memoryBaseDir(dataDir), ".aliases.json");
}

const emptyDoc = (): MemoryAliasDoc => ({ version: 1, updatedAt: 0, aliases: {} });

function openAliasDoc(dataDir: string) {
	return openVersionedDoc<MemoryAliasDoc>({
		file: memoryAliasesPath(dataDir),
		label: "记忆显示别名",
		versions: [1],
		empty: emptyDoc,
		parse: (obj) => {
			if (obj.version !== 1 || !obj.aliases || typeof obj.aliases !== "object" || Array.isArray(obj.aliases)) {
				return null;
			}
			const aliases: MemoryAliasMap = {};
			for (const [key, value] of Object.entries(obj.aliases as Record<string, unknown>)) {

				if (typeof key !== "string" || typeof value !== "string") continue;
				const clean = value.trim();
				if (!clean) continue;
				aliases[key] = clean.slice(0, MEMORY_ALIAS_MAX_CHARS);
			}
			return { version: 1, updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : 0, aliases };
		},
		serialize: (doc) => ({ version: 1, updatedAt: doc.updatedAt, aliases: { ...doc.aliases } }),
	});
}

const writeChains = new Map<string, Promise<unknown>>();

function enqueueAliasWrite<T>(file: string, operation: () => Promise<T>): Promise<T> {
	const previous = writeChains.get(file) ?? Promise.resolve();
	const run = previous.then(operation, operation);
	const tail = run.then(
		() => {},
		() => {},
	);
	writeChains.set(file, tail);
	void tail.then(() => {
		if (writeChains.get(file) === tail) writeChains.delete(file);
	});
	return run;
}

export function readMemoryAliases(dataDir: string): MemoryAliasMap {
	return { ...openAliasDoc(dataDir).read().aliases };
}

export async function setMemoryAlias(dataDir: string, input: MemoryAliasSetInput): Promise<MemoryAliasMap> {
	const path = input.kind === "folder" ? normalizeMemoryFolderPath(input.path) : normalizeMemoryDocPath(input.path);
	const alias = String(input.alias ?? "")

		.replace(/[\u0000-\u001f\u007f]+/g, " ")
		.trim()
		.slice(0, MEMORY_ALIAS_MAX_CHARS);
	const doc = openAliasDoc(dataDir);
	return enqueueAliasWrite(doc.file, async () => {
		const current = doc.assertWritable();
		const aliases: MemoryAliasMap = { ...current.aliases };
		if (alias) aliases[path] = alias;
		else delete aliases[path];

		await doc.write({ version: 1, updatedAt: Date.now(), aliases });
		return aliases;
	});
}

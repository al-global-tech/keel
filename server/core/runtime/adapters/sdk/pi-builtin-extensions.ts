import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createCodemodeExtension, createToolSearchExtension } from "@earendil-works/pi-coding-agent";

export interface PiBuiltinExtension {
	name: string;
	factory: (pi: any) => void | Promise<void>;
	builtin: true;
	replaceable?: boolean;
}

export const PI_HOST_OWNED_BUILTIN_EXTENSIONS: readonly string[] = ["mcp"];

export const PI_SESSION_BUILTIN_EXTENSIONS: readonly string[] = ["codemode", "tool-search"];

export function resolvePiExtensionsIndexPath(): string | null {
	try {
		const entry = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
		const candidate = join(dirname(entry), "extensions", "index.js");
		if (existsSync(candidate)) return candidate;
	} catch {}
	return null;
}

function fallbackFactories(): PiBuiltinExtension[] {
	return [
		{ name: "codemode", factory: createCodemodeExtension(), builtin: true, replaceable: true },
		{ name: "tool-search", factory: createToolSearchExtension(), builtin: true, replaceable: true },
	];
}

let cached: Promise<PiBuiltinExtension[]> | null = null;

export function piAllBuiltinExtensions(): Promise<PiBuiltinExtension[]> {
	cached ??= load();
	return cached;
}

export async function piSessionBuiltinExtensions(): Promise<PiBuiltinExtension[]> {
	const all = await piAllBuiltinExtensions();
	return all.filter((entry) => PI_SESSION_BUILTIN_EXTENSIONS.includes(entry.name));
}

async function load(): Promise<PiBuiltinExtension[]> {
	const entries = await readPiBuiltins();
	return entries.filter((entry) => !PI_HOST_OWNED_BUILTIN_EXTENSIONS.includes(entry.name));
}

async function readPiBuiltins(): Promise<PiBuiltinExtension[]> {
	const indexPath = resolvePiExtensionsIndexPath();
	if (indexPath) {
		try {
			const mod = (await import(pathToFileURL(indexPath).href)) as {
				builtInExtensions?: Array<{ name?: unknown; factory?: unknown; replaceable?: unknown }>;
			};
			const list = Array.isArray(mod.builtInExtensions) ? mod.builtInExtensions : [];
			const entries = list
				.filter(
					(ext): ext is { name: string; factory: (pi: any) => void | Promise<void>; replaceable?: boolean } =>
						typeof ext?.name === "string" && ext.name.length > 0 && typeof ext.factory === "function",
				)
				.map((ext) => ({
					name: ext.name,
					factory: ext.factory,
					builtin: true as const,
					...(ext.replaceable === true ? { replaceable: true } : {}),
				}));
			if (entries.length > 0) return entries;
		} catch {}
	}
	return fallbackFactories();
}

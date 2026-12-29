import { join, sep } from "node:path";

export type KernelSource = "global-npm" | "userdata-runtime" | "bundled";

export interface KernelResolution {
	source: KernelSource;
	entry: string;
}

export interface ResolveKernelEntryInput {

	globalEntry: string | null;

	runtimeEntry: string | null;

	bundledEntry: string | null;
}

export function pickKernelSource(input: ResolveKernelEntryInput): KernelResolution | null {
	if (input.globalEntry) return { source: "global-npm", entry: input.globalEntry };
	if (input.runtimeEntry) return { source: "userdata-runtime", entry: input.runtimeEntry };
	if (input.bundledEntry) return { source: "bundled", entry: input.bundledEntry };
	return null;
}

export function globalKernelEntry(globalRoot: string): string {
	return [globalRoot, "dist", "server", "index.js"].join(sep);
}

export const AUTHORITY_CACHE_FILENAME = "kernel-authority.json";

export const AUTHORITY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface AuthorityCache {
	npmPrefix: string;
	at: number;
}

export function buildAuthorityCache(npmPrefix: string, now: number): string {
	const payload: AuthorityCache = { npmPrefix, at: now };
	return `${JSON.stringify(payload)}\n`;
}

export function readAuthorityCache(raw: string | null, now: number, ttlMs = AUTHORITY_CACHE_TTL_MS): string | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as Partial<AuthorityCache>;
		if (typeof parsed.npmPrefix !== "string" || !parsed.npmPrefix.trim()) return null;
		if (typeof parsed.at !== "number" || !Number.isFinite(parsed.at)) return null;
		if (now < parsed.at || now - parsed.at > ttlMs) return null;
		return parsed.npmPrefix;
	} catch {
		return null;
	}
}

export function authorityCachePath(userDataDir: string): string {
	return join(userDataDir, AUTHORITY_CACHE_FILENAME);
}

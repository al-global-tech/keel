import { resolve } from "node:path";
import type { SettingsStorePort } from "../../contracts/settings-store.js";
import { discoverRecentProjectsFromDisk } from "../../session-parser.js";
import { piSessionsRoot } from "../../session-search.js";

const DISCOVERY_LIMIT = 30;

const DISCOVERY_TTL_MS = 60_000;

export interface ProjectEntry {
	path: string;
	lastUsed: number;
	name?: string;
}

export interface ProjectSourceOptions {

	store: SettingsStorePort;

	agentDir?: string;

	sessionRoots?: readonly string[];
	discoveryTtlMs?: number;
	discoveryLimit?: number;
}

export interface ProjectSource {

	recent(clientId: string): Promise<ProjectEntry[]>;

	removed(clientId: string): readonly string[];
	nameOf?(path: string): string | undefined;
	forget(clientId: string, path: string): void;

	close(): void;
}

function defaultSessionRoots(dataDir: string, agentDir?: string): string[] {

	const roots = [...new Set([...(agentDir ? [resolve(agentDir, "sessions")] : []), resolve(dataDir, "sessions")])];
	const extra = piSessionsRoot();
	if (extra) roots.push(resolve(extra));
	return roots;
}

export function createProjectSource(options: ProjectSourceOptions): ProjectSource {
	const store = options.store;
	const roots = options.sessionRoots ? [...options.sessionRoots] : defaultSessionRoots(store.dataDir, options.agentDir);
	const ttl = options.discoveryTtlMs ?? DISCOVERY_TTL_MS;
	const limit = options.discoveryLimit ?? DISCOVERY_LIMIT;
	let scannedAt: number | null = null;
	let scanning: Promise<void> | null = null;
	let closed = false;

	async function scanFromDisk(): Promise<void> {
		try {
			store.mergeDiscoveredProjects(await discoverRecentProjectsFromDisk(roots, limit));
			scannedAt = Date.now();
		} catch {

		} finally {
			scanning = null;
		}
	}

	function discover(): Promise<void> {
		if (!scanning) scanning = scanFromDisk();
		return scanning;
	}

	return {
		async recent(clientId) {

			if (!closed && (scannedAt === null || Date.now() - scannedAt >= ttl)) await discover();
			return store.getRecentProjects(clientId);
		},
		removed(clientId) {
			return store.getRemovedProjects(clientId);
		},
		nameOf(path) {
			return store.getProjectName?.(path);
		},
		forget(clientId, path) {
			store.removeProject(clientId, path);
		},
		close() {
			closed = true;
		},
	};
}

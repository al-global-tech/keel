import { normalizePathKey, RECENT_PROJECTS_MAX } from "../../projects-schema.js";
import type { ProjectSummary, ServerMessage } from "../../../../../shared/protocol.js";
import type { TransportPort } from "../../contracts/ports.js";

export interface ProjectEntry {
	path: string;
	lastUsed: number;
	name?: string;
}

export interface RecentProjectsSource {
	recent(clientId: string): Promise<ProjectEntry[]>;
	removed(clientId: string): readonly string[];
	nameOf?(path: string): string | undefined;
}

export interface PushProjectsInput {
	transport: TransportPort;
	clientId: string;
	cwd: string;
	source: RecentProjectsSource;

	now?: number;
}

export interface OrderProjectsInput {
	cwd: string;
	recent: readonly ProjectEntry[];
	removed: readonly string[];
	cwdName?: string;
}

export function orderProjects(input: OrderProjectsInput): ProjectSummary[] {
	const currentKey = normalizePathKey(input.cwd);
	const removedKeys = new Set(input.removed.map(normalizePathKey));
	const copied: ProjectSummary[] = input.recent.map((p) => ({
		path: p.path,
		lastUsed: p.lastUsed,
		...(p.name ? { name: p.name } : {}),
	}));
	const known = copied.some((p) => normalizePathKey(p.path) === currentKey);
	if (removedKeys.has(currentKey) || known) return copied;
	return [{ path: input.cwd, lastUsed: 0, ...(input.cwdName ? { name: input.cwdName } : {}) }, ...copied].slice(
		0,
		RECENT_PROJECTS_MAX,
	);
}

export function buildProjectsFrame(projects: readonly ProjectSummary[]): ServerMessage {
	return { type: "projects", projects: [...projects] };
}

async function readProjects(input: PushProjectsInput): Promise<ProjectSummary[] | undefined> {
	try {
		const recent = await input.source.recent(input.clientId);
		return orderProjects({
			cwd: input.cwd,
			recent,
			removed: input.source.removed(input.clientId),
			cwdName: input.source.nameOf?.(input.cwd),
		});
	} catch {
		return undefined;
	}
}

export async function pushProjects(input: PushProjectsInput): Promise<ProjectSummary[]> {
	const projects = await readProjects(input);
	if (!projects) return [];
	if (!input.transport.isClosed()) input.transport.send(buildProjectsFrame(projects));
	return projects;
}

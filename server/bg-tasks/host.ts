import { join } from "node:path";
import { BgTaskRegistry } from "./registry.js";
import type { BgTaskRegistryOptions } from "./types.js";

export function bgTasksDir(dataDir: string): string {
	return join(dataDir, "bg-tasks");
}

const hosts = new Map<string, BgTaskRegistry>();

export function backgroundTaskHost(
	dataDir: string,
	hooks: Pick<BgTaskRegistryOptions, "onChange" | "onTerminal" | "onProgress"> = {},
): BgTaskRegistry {
	const dir = bgTasksDir(dataDir);
	const existing = hosts.get(dir);
	if (existing) {
		existing.setHooks(hooks);
		return existing;
	}
	const created = new BgTaskRegistry({ dir: () => dir, ...hooks });
	hosts.set(dir, created);
	return created;
}

export function currentBackgroundTaskHost(dataDir: string): BgTaskRegistry | undefined {
	return hosts.get(bgTasksDir(dataDir));
}

export async function disposeBackgroundTaskHost(): Promise<void> {
	const all = [...hosts.values()];
	hosts.clear();
	await Promise.allSettled(all.map((host) => host.dispose()));
}

export function resetBackgroundTaskHostForTests(): void {
	hosts.clear();
}

import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

export const PLUGIN_STATE_FILES: readonly string[] = ["storage.json", "secrets.bin", "schedules.json", ".pi-approved"];

export function pluginsRootDir(dataDir: string): string {
	return join(dataDir, "plugins");
}

export function pluginCodeDir(dataDir: string, id: string): string {
	return join(pluginsRootDir(dataDir), id);
}

export function pluginStateDir(dataDir: string, id: string): string {
	return join(dataDir, "plugin-data", id);
}

export function pluginStateFile(dataDir: string, id: string, name: string): string {
	return join(pluginStateDir(dataDir, id), name);
}

export function migratePluginState(dataDir: string, id: string): string[] {
	const codeDir = pluginCodeDir(dataDir, id);
	const stateDir = pluginStateDir(dataDir, id);
	const moved: string[] = [];
	for (const name of PLUGIN_STATE_FILES) {
		const from = join(codeDir, name);
		const to = join(stateDir, name);
		if (!existsSync(from) || existsSync(to)) continue;
		try {
			mkdirSync(stateDir, { recursive: true });
			renameSync(from, to);
			moved.push(name);
		} catch {
			try {
				copyFileSync(from, to);
				rmSync(from, { force: true });
				moved.push(name);
			} catch (err) {
				console.warn(`[plugins] 迁移插件状态失败 ${from} → ${to}:`, err instanceof Error ? err.message : err);
			}
		}
	}
	return moved;
}

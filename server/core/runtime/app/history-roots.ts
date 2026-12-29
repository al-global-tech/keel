import { existsSync } from "node:fs";
import { basename, dirname, join, resolve as resolveFsPath } from "node:path";
import { sessionDirOfBase } from "../adapters/sdk/session-persist.js";
import { normalizePathKey } from "../projects-schema.js";
import { resolveWorkspaceSessionDir } from "../remote-workspace.js";
import { piSessionsRoot } from "../session-search.js";

export class HistoryRoots {
	private readonly learnedRoots = new Map<string, string>();

	constructor(
		private readonly dataDir: () => string | undefined,
		private readonly cwd: () => string,
	) {}

	noteSessionFile(file: string | undefined, cwd = this.cwd()): void {
		if (!file || !cwd) return;
		this.learnedRoots.set(normalizePathKey(cwd), dirname(file));
	}

	root(): string | undefined {
		return this.rootFor(this.cwd());
	}

	rootFor(targetCwd: string): string | undefined {
		return this.resolveFor(targetCwd).root;
	}

	resolveFor(targetCwd: string): { root?: string; matchCwd?: string } {
		if (!targetCwd) return {};
		const learned = this.learnedRoots.get(normalizePathKey(targetCwd));
		if (learned) return { root: learned };
		let derived: string | undefined;
		try {
			const base = resolveWorkspaceSessionDir(this.dataDir(), targetCwd);
			derived = sessionDirOfBase(base) ?? undefined;
		} catch {
			derived = undefined;
		}
		const flat = piSessionsRoot();
		if (flat) {
			const flatDir = resolveFsPath(flat);
			const perProject = derived ? join(flatDir, basename(derived)) : undefined;
			if (perProject && existsSync(perProject)) return { root: perProject };
			return { root: flatDir, matchCwd: targetCwd };
		}
		return { root: derived };
	}
}

import { homedir } from "node:os";
import type { TranscriptLocator } from "./ports.js";
import type { EngineId } from "./types.js";

export function sanitizeClaudeProjectKey(cwd: string): string {
	return cwd.replace(/[^a-zA-Z0-9]/g, "-");
}

export interface DefaultLocatorOptions {
	homeDir?: string;
	env?: NodeJS.ProcessEnv;
}

export function createDefaultLocator(options: DefaultLocatorOptions = {}): TranscriptLocator {
	const home = options.homeDir ?? homedir();
	const env = options.env ?? process.env;
	const roots: Record<EngineId, string | null> = {
		claude: `${env.CLAUDE_CONFIG_DIR?.trim() || `${home}/.claude`}/projects`,
		codex: `${env.CODEX_HOME?.trim() || `${home}/.codex`}/sessions`,
		pi: env.PI_CODING_AGENT_SESSION_DIR?.trim() || `${env.PI_CODING_AGENT_DIR?.trim() || `${home}/.pi/agent`}/sessions`,
	};
	return {
		rootFor(engine) {
			return roots[engine] ?? null;
		},
	};
}

export function createFixedLocator(map: Record<EngineId, string | null>): TranscriptLocator {
	return {
		rootFor(engine) {
			return map[engine] ?? null;
		},
	};
}

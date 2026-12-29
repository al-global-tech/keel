import { getAgentDir, SettingsManager } from "@earendil-works/pi-coding-agent";

export function resolveShellPath(cwd: string): string | undefined {
	try {
		return SettingsManager.create(cwd, getAgentDir()).getShellPath();
	} catch {
		return undefined;
	}
}

import { findMostRecentSessionFileFast } from "../session-parser.js";

export interface LeadingSessionInput {

	root: string | undefined;

	cwd: string;

	openFiles: () => readonly (string | undefined)[];

	findSessionOwner?: (file: string) => { connected?: boolean; isStreaming: boolean } | undefined;
}

export async function resolveLeadingSessionFile(input: LeadingSessionInput): Promise<string | undefined> {
	if (!input.root) return undefined;
	let recent: string | undefined;
	try {
		recent = await findMostRecentSessionFileFast(input.root, input.cwd);
	} catch {
		return undefined;
	}
	if (!recent) return undefined;
	if (input.openFiles().includes(recent)) return undefined;
	try {
		const owner = input.findSessionOwner?.(recent);
		if (owner && (owner.connected === true || owner.isStreaming)) return undefined;
	} catch {

		return undefined;
	}
	return recent;
}
export { sessionIdFromSessionFile as convIdFromFile } from "../subagent-link.js";

import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { assertSupportedTranscriptVersion, openSessionManagerAsync } from "../../session-open.js";
import { normalizeTitle } from "../../kernel/conversation/index.js";

export interface RenameSessionFileInput {
	sessionFile: string;
	title: string;
}

async function requireSessionFile(sessionFile: string): Promise<string> {
	const resolvedPath = resolve(sessionFile);
	let isFile = false;
	try {
		isFile = (await stat(resolvedPath)).isFile();
	} catch {
		isFile = false;
	}
	if (!isFile) throw new Error(`会话记录不存在，已拒绝写入会话名：${resolvedPath}`);
	return resolvedPath;
}

export async function renameSessionFile(input: RenameSessionFileInput): Promise<{ ok: true; title: string }> {
	const title = normalizeTitle(input.title);
	const sessionFile = await requireSessionFile(input.sessionFile);

	assertSupportedTranscriptVersion(sessionFile);
	const manager = await openSessionManagerAsync(sessionFile);
	manager.appendSessionInfo(title);

	return { ok: true, title: manager.getSessionName() ?? title };
}

export async function readSessionName(sessionFile: string): Promise<string | undefined> {
	try {
		const manager = await openSessionManagerAsync(await requireSessionFile(sessionFile));
		return manager.getSessionName();
	} catch {
		return undefined;
	}
}

import type { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";
import type { ConversationId } from "../../contracts/ids.js";
import { normalizePathKey } from "../../projects-schema.js";

const SESSION_ID_IN_FILE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;

export function resolveConversationByRowId(
	registry: ConversationRegistry<Conversation>,
	rawId: string,
	sessionIdOf?: (conversationId: string) => string | undefined,
): Conversation | undefined {
	const raw = rawId.trim();
	if (!raw) return undefined;
	const direct = registry.get(raw as ConversationId);
	if (direct) return direct;
	const want = normalizePathKey(raw);
	const byFile =
		registry.bySessionFile(raw) ??
		registry.list().find((c) => c.meta.sessionFile && normalizePathKey(c.meta.sessionFile) === want);
	if (byFile) return byFile;
	const lower = raw.toLowerCase();
	return registry
		.list()
		.find(
			(c) =>
				sessionIdOf?.(c.id) === raw ||
				(c.meta.sessionFile ? SESSION_ID_IN_FILE.exec(c.meta.sessionFile)?.[1]?.toLowerCase() === lower : false),
		);
}

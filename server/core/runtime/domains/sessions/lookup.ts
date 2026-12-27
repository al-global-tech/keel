import type { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";
import type { ConversationId } from "../../contracts/ids.js";
import { normalizePathKey } from "../../projects-schema.js";

/** pi 的转录文件名就是 session id：`<uuid>.jsonl`。 */
const SESSION_ID_IN_FILE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;

/**
 * 会话行 id → 对话。侧栏发来的 id 与会话行同源（pi 的行 id 就是 session id），
 * 注册表按对话 id 存——**两种 id 空间都要认**，否则「关闭子代理」「关闭对话」只会回一句
 * 「该对话不存在或已关闭」，行也就一直留着。转录路径同样认（历史行发给服务端的 id）。
 */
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

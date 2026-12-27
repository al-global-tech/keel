import { randomUUID } from "node:crypto";

/**
 * 新会话的稳定身份：直接用会话 UUID（与 pi 转录文件名 `<ts>_<uuid>.jsonl` 里的 uuid 同一个值）。
 *
 * 以前是进程内句柄 `c-1` / `c-2`（每个客户端各自从 `c-1` 数、重启就重排）——那只是运行时的临时别名，
 * 一旦被当成身份（跨客户端投递、落盘、传给子代理 / 插件）就会撞号。
 * 见 design/2026-12-24-unified-conversation-management.md §2.2 与
 * design/2026-12-27-plugin-delivery-stable-identity.md。
 */
export function newConversationId(): string {
	return randomUUID();
}

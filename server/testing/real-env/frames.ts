/**
 * 服务端出帧的**折叠器**：把一轮会话里收到的 `snapshot` + `snapshot_delta` 还原成一份 `UiState`。
 *
 * 为什么必须有它：服务端只在会话**首帧**发整份 `snapshot`，之后每一帧都是 `snapshot_delta`
 * （`state` 里除 `messages` 之外的字段 + `appended` 新消息）。真机用例里直接找
 * `frames.filter(f => f.type === "snapshot").at(-1)` 会**一直读到开局那份空状态**——
 * 「队列看起来是空的」「isStreaming 一直是 false」这类假绿/假红都出在这（#1268 的验证脚本
 * 第一版就栽在这儿）。折叠规则与前端 `web/src/state/chat/reducer/snapshots.ts` 同一口径。
 */
import type { ServerMessage } from "../../../shared/protocol.js";
import type { UiState } from "../../../shared/protocol-ui.js";

/** 出帧列表里的一条（`ServerMessage` 已经是联合类型，这里放宽成可索引的帧便于测试断言）。 */
export type CapturedFrame = ServerMessage & { type: string; [key: string]: unknown };

/** 折叠同一会话的快照与增量帧，得到当前状态（没有 `snapshot` 时返回 undefined）。 */
export function foldServerState(frames: readonly CapturedFrame[]): UiState | undefined {
	let state: UiState | undefined;
	for (const frame of frames) {
		if (frame.type === "snapshot") {
			const snapshot = frame as Extract<ServerMessage, { type: "snapshot" }>;
			state = { ...snapshot.state, messages: [...snapshot.state.messages] };
			continue;
		}
		if (frame.type !== "snapshot_delta") continue;
		const delta = frame as Extract<ServerMessage, { type: "snapshot_delta" }>;
		// `cacheOnly` 的增量属于别的（后台）会话：不能掺进当前这份。
		if (delta.cacheOnly) continue;
		if (state && delta.conversationId !== state.conversationId) continue;
		state = {
			...delta.state,
			messages: [...(state?.messages ?? []), ...(delta.appended ?? [])],
		} as UiState;
	}
	return state;
}

/** 出帧里的提示气泡文案（按出现顺序，中英取中文那一列）。 */
export function noticeTexts(frames: readonly CapturedFrame[]): string[] {
	return frames.filter((f) => f.type === "notice").map((f) => String((f as { text?: unknown }).text ?? ""));
}

/** 轮询等待某个条件成立（默认 10s）。断言失败时用例自己再 `expect` 一次给出可读差异。 */
export async function waitUntil(
	predicate: () => boolean | Promise<boolean>,
	opts: { timeoutMs?: number; intervalMs?: number; label?: string } = {},
): Promise<void> {
	const timeoutMs = opts.timeoutMs ?? 10_000;
	const intervalMs = opts.intervalMs ?? 25;
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		if (await predicate()) return;
		if (Date.now() >= deadline) throw new Error(`等待超时（${timeoutMs}ms）${opts.label ? `：${opts.label}` : ""}`);
		await new Promise((r) => setTimeout(r, intervalMs));
	}
}

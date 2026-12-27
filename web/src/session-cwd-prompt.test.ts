import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerMessage } from "./types";
import { sessionFrames } from "./state/chat/frames/session";
import {
	clearSessionCwdPrompt,
	getSessionCwdPrompt,
	requestSessionCwdPrompt,
	subscribeSessionCwdPrompt,
} from "./session-cwd-prompt";

afterEach(() => clearSessionCwdPrompt());

function progressFrame(overrides: Record<string, unknown>): ServerMessage {
	return {
		type: "transition_progress",
		kind: "session",
		target: "/tmp/transcript.jsonl",
		phase: "error",
		progress: 100,
		text: "无法确定这份会话属于哪个目录",
		textEn: "Cannot tell which directory this session belongs to",
		...overrides,
	} as unknown as ServerMessage;
}

describe("session-cwd-prompt", () => {
	it("request / clear 通知订阅者，重复 request 同一路径不重复通知", () => {
		const listener = vi.fn();
		const unsubscribe = subscribeSessionCwdPrompt(listener);
		requestSessionCwdPrompt({ path: "/tmp/a.jsonl" });
		requestSessionCwdPrompt({ path: "/tmp/a.jsonl" });
		expect(listener).toHaveBeenCalledTimes(1);
		expect(getSessionCwdPrompt()).toEqual({ path: "/tmp/a.jsonl" });
		clearSessionCwdPrompt();
		expect(listener).toHaveBeenCalledTimes(2);
		expect(getSessionCwdPrompt()).toBeNull();
		unsubscribe();
	});

	it("服务端带 session_cwd_unknown 的错误帧会弹目录确认（#1241）", () => {
		const ctx = { pendingCwdRef: { current: null } } as never;
		sessionFrames.transition_progress!(
			ctx,
			progressFrame({ code: "session_cwd_unknown", target: "/tmp/x.jsonl" }) as never,
		);
		expect(getSessionCwdPrompt()).toEqual({ path: "/tmp/x.jsonl" });
	});

	it("其它错误帧 / 完成帧不弹目录确认", () => {
		const ctx = { pendingCwdRef: { current: null } } as never;
		sessionFrames.transition_progress!(ctx, progressFrame({}) as never);
		expect(getSessionCwdPrompt()).toBeNull();
		sessionFrames.transition_progress!(ctx, progressFrame({ phase: "done", code: "session_cwd_unknown" }) as never);
		expect(getSessionCwdPrompt()).toBeNull();
	});
});

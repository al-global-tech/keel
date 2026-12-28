import { describe, expect, it } from "vitest";
import { restoreTranscriptTitle } from "./host-frames.js";

type Conv = Parameters<typeof restoreTranscriptTitle>[0];

function convOf(meta: { kind: "user" | "child" | "bot" | "cli"; sessionFile?: string; title: string }): Conv {
	const conv = {
		meta: { ...meta },
		rename(title: string) {
			conv.meta.title = title;
		},
	};
	return conv as unknown as Conv;
}

/**
 * 回归（持久子代理重开后标题变「新对话」）：`onOpened` 里 `restoreSubagentLink` 先把 `kind`
 * 从 `user` 还原成 `child`，再调本函数；旧判据 `kind !== "user"` 直接 bail，标题就停在占位。
 */
describe("restoreTranscriptTitle", () => {
	it("子会话（kind 已还原成 child）标题还是占位时，仍从转录恢复", () => {
		const conv = convOf({ kind: "child", sessionFile: "/s/a.jsonl", title: "新对话" });
		expect(restoreTranscriptTitle(conv, "这是一个持久子代理功能测试")).toBe(true);
		expect(conv.meta.title).toBe("这是一个持久子代理功能测试");
	});

	it("已有标题不覆盖（用户改过名 / 派发时带的标题）", () => {
		const conv = convOf({ kind: "child", sessionFile: "/s/a.jsonl", title: "我改过的名字" });
		expect(restoreTranscriptTitle(conv, "转录里的标题")).toBe(false);
		expect(conv.meta.title).toBe("我改过的名字");
	});

	it("转录没有标题（或就是占位）不动", () => {
		const conv = convOf({ kind: "user", sessionFile: "/s/a.jsonl", title: "新对话" });
		expect(restoreTranscriptTitle(conv, undefined)).toBe(false);
		expect(restoreTranscriptTitle(conv, "新对话")).toBe(false);
		expect(conv.meta.title).toBe("新对话");
	});

	it("没有转录路径不动", () => {
		const conv = convOf({ kind: "child", title: "新对话" });
		expect(restoreTranscriptTitle(conv, "标题")).toBe(false);
		expect(conv.meta.title).toBe("新对话");
	});
});

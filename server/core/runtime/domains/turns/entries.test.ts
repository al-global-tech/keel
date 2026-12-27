import { describe, expect, it } from "vitest";
import type { TurnAgentMessage } from "../../contracts/turns.js";
import { lastAssistantError } from "./entries.js";

function msg(role: string, content: string, extra: Record<string, unknown> = {}): TurnAgentMessage {
	return { role, content, ...extra } as unknown as TurnAgentMessage;
}

describe("回合错误收口：回合终态只看最后一条 assistant（AGENTS 红线）", () => {
	it("最后一条 assistant 带 errorMessage 时判为本轮失败（不因更早的成功消息掩盖）", () => {
		const history = [
			msg("user", "第一问"),
			msg("assistant", "正常回复"),
			msg("user", "第二问"),
			msg("assistant", "", { errorMessage: "Bad Gateway synthetic 502" }),
		];
		expect(lastAssistantError(history)).toContain("Bad Gateway");
	});

	it("报错之后已有新的成功 assistant 回复时不再判错（重试/继续成功后恢复收口）", () => {
		const history = [msg("assistant", "", { errorMessage: "Connection error" }), msg("assistant", "恢复后的正常回复")];
		expect(lastAssistantError(history)).toBeUndefined();
	});

	it("尾随 user 追问不改变最后一条 assistant 的既有错误结论（避免连发追问丢掉上一轮失败态）", () => {
		const history = [msg("assistant", "", { errorMessage: "旧错误" }), msg("user", "新一轮提问")];
		expect(lastAssistantError(history)).toBe("旧错误");
	});
});

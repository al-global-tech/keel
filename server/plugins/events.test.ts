import { describe, expect, it } from "vitest";
import { emitRunEvent, waitRunEnd } from "./events.js";

function makeHost() {
	return {
		chatWaiters: [] as Array<{ conversationId: string; runId?: string; done: (ended: boolean) => void }>,
		loaded: new Map(),
	} as any;
}

describe("waitRunEnd 只按 runId 认领本轮", () => {
	it("同 runId 的 run_end 立即结束等待（不看 conversationId）", async () => {
		const host = makeHost();
		const p = waitRunEnd(host, "c-2", 1000, "pr-run-1");
		emitRunEvent(host, { type: "run_end", conversationId: "c-9", runId: "pr-run-1" } as any);
		await expect(p).resolves.toBe(true);
	});

	it("不同 runId 的 run_end 不认领，即使 conversationId 相同", async () => {
		const host = makeHost();
		const p = waitRunEnd(host, "c-2", 50, "pr-run-1");
		emitRunEvent(host, { type: "run_end", conversationId: "c-2", runId: "pr-other" } as any);
		await expect(p).resolves.toBe(false);
	});

	it("没有 runId 时直接返回 false，不注册等待者（不再按 conversationId 猜）", async () => {
		const host = makeHost();
		await expect(waitRunEnd(host, "c-2", 50)).resolves.toBe(false);
		expect(host.chatWaiters.length).toBe(0);
	});
});

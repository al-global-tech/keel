import { describe, expect, it } from "vitest";
import { createDispatchSurfaceAdapter } from "./dispatch-adapter.js";
import { DISPATCH_SURFACE } from "./dispatch-surface.js";

/**
 * 回归（临时子代理打不开）：打开会话时 `findLocalSession` 要能问「本端有没有这条驻留对话」。
 * 以前 ws 网关直接读 `cs.surface`——那不是 DispatchSession 的成员，适配面永远给不出来，
 * 于是只查转录文件：持久化会话能开，一次性子代理（没有转录文件）一律 session_not_found。
 */
describe("dispatch 适配面 · 本端驻留解析", () => {
	it("findLocalConversation 在生成面里，且经适配后仍可调用", () => {
		expect(DISPATCH_SURFACE).toContain("findLocalConversation");
		const adapter = createDispatchSurfaceAdapter({
			cwd: "/w",
			workspaceRoots: [],
			findLocalConversation: (key: { engine: string; id: string }) =>
				key.id === "sa-1" ? { convId: "sa-1" } : undefined,
		});
		expect(adapter.findLocalConversation?.({ engine: "pi", id: "sa-1" })).toEqual({ convId: "sa-1" });
		expect(adapter.findLocalConversation?.({ engine: "pi", id: "sa-2" })).toBeUndefined();
	});

	it("未接入时保持 undefined（可选能力，按能力探测语义，不是必填成员）", () => {
		const adapter = createDispatchSurfaceAdapter({ cwd: "/w", workspaceRoots: [] });
		expect(adapter.findLocalConversation).toBeUndefined();
	});
});

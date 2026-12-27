import { describe, expect, it } from "vitest";
import { Conversation, ConversationRegistry, type ConversationInit } from "../../kernel/conversation/index.js";
import type { ConversationId } from "../../contracts/ids.js";
import { dismissConversation } from "./admin.js";

function conv(id: string, over: Partial<ConversationInit> = {}): Conversation {
	return new Conversation({ id, clientId: "test-client", cwd: "/repo/app", kind: "user", createdAt: 1_000, ...over });
}

function setup() {
	const registry = new ConversationRegistry<Conversation>();
	const parent = conv("c-1", { title: "父对话" });
	const running = conv("c-2", { kind: "subagent", parentId: "c-1", title: "跑着的子代理" });
	running.beginTurn(1_000);
	const finished = conv("c-3", { kind: "subagent", parentId: "c-1", title: "跑完的子代理" });
	const closed: string[] = [];
	for (const c of [parent, running, finished]) registry.add(c);
	const dismiss = (over: { withFinishedSubagents?: boolean; closeAllSubagents?: boolean } = {}) =>
		dismissConversation({
			registry,
			now: () => 2_000,
			conversationId: "c-1" as ConversationId,
			closeSession: (id) => closed.push(id),
			...over,
		});
	return { registry, closed, dismiss };
}

describe("dismissConversation", () => {
	it("不连带子代理时只关主对话，子代理留在注册表", async () => {
		const { registry, closed, dismiss } = setup();
		const result = await dismiss();
		expect(result).toEqual({ dismissed: true, closedSubagents: [] });
		expect(registry.has("c-1" as ConversationId)).toBe(false);
		expect(registry.has("c-2" as ConversationId)).toBe(true);
		expect(registry.has("c-3" as ConversationId)).toBe(true);
		expect(closed).toEqual(["c-1"]);
	});

	it("withFinishedSubagents 只关跑完的，还在跑的不动", async () => {
		const { registry, closed, dismiss } = setup();
		const result = await dismiss({ withFinishedSubagents: true });
		expect(result.closedSubagents).toEqual(["c-3"]);
		expect(registry.has("c-2" as ConversationId)).toBe(true);
		expect(closed).toEqual(["c-3", "c-1"]);
	});

	it("closeAllSubagents（force）连运行中的子代理一起摘掉", async () => {
		const { registry, closed, dismiss } = setup();
		const result = await dismiss({ closeAllSubagents: true });
		expect([...result.closedSubagents].sort()).toEqual(["c-2", "c-3"]);
		expect(registry.has("c-2" as ConversationId)).toBe(false);
		expect(registry.has("c-3" as ConversationId)).toBe(false);
		expect(registry.has("c-1" as ConversationId)).toBe(false);
		expect([...closed].sort()).toEqual(["c-1", "c-2", "c-3"]);
	});
});

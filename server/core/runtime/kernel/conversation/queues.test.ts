import { describe, expect, it } from "vitest";
import { ConversationQueues } from "./queues.js";

describe("会话排队队列对账：消费后快照不得残留已投递条目", () => {
	it("followUp 被 SDK 消费（SDK 队列变短）后，对账结果立即从 snapshotView 消失", () => {
		const queues = new ConversationQueues();
		queues.enqueue("followUp", "第一条排队", { clientId: "f1" });
		queues.enqueue("followUp", "第二条排队", { clientId: "f2" });

		queues.reconcile("followUp", ["第一条排队", "第二条排队"]);
		expect(queues.view().followUp).toEqual(["第一条排队", "第二条排队"]);
		expect(queues.view().entries?.followUp).toHaveLength(2);

		// SDK 消费了两条 followUp 合成一次批量回合：SDK 侧队列清空，本地投影也必须清空。
		queues.reconcile("followUp", []);
		expect(queues.view()).toMatchObject({ followUp: [], entries: { followUp: [] } });
	});

	it("部分消费时按文本对账保留未消费项，且清掉对应已投递的幂等 id", () => {
		const queues = new ConversationQueues();
		queues.enqueue("followUp", "第一条排队", { clientId: "f1" });
		queues.enqueue("followUp", "第二条排队", { clientId: "f2" });

		queues.reconcile("followUp", ["第二条排队"]);
		expect(queues.view().followUp).toEqual(["第二条排队"]);
		expect(queues.view().entries?.followUp.map((q) => q.clientId)).toEqual(["f2"]);
	});

	it("插队 steering 与排队 followUp 相互隔离：清空 steering 不影响 followUp", () => {
		const queues = new ConversationQueues();
		queues.enqueue("steer", "插队指令", { clientId: "s1" });
		queues.enqueue("followUp", "排队指令", { clientId: "q1" });

		queues.reconcile("steer", []);
		expect(queues.view().steering).toEqual([]);
		expect(queues.view().followUp).toEqual(["排队指令"]);
	});

	it("多条排队项在快照中保持为独立字符串条目，不合并拼接", () => {
		const queues = new ConversationQueues();
		queues.enqueue("followUp", "第一句", { clientId: "a" });
		queues.enqueue("followUp", "第二句", { clientId: "b" });
		expect(queues.view().followUp).toEqual(["第一句", "第二句"]);
	});
});

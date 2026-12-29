import { describe, expect, it } from "vitest";
import { SessionManager, buildSessionContext } from "@earendil-works/pi-coding-agent";
import { calibrateSessionLeaf, selectBestSessionLeaf } from "./session-branch.js";

describe("session-branch compaction leaf preservation (#1266)", () => {
	it("压缩节点作为最新分支进展时，断连重开校准叶指针不会回退到更早的侧枝", () => {
		const manager = SessionManager.inMemory("/proj");
		const u1 = manager.appendMessage({
			role: "user",
			content: [{ type: "text", text: "u1" }],
			timestamp: Date.parse("2026-12-29T09:00:00.000Z"),
		});
		const a1 = manager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "a1" }],
			timestamp: Date.parse("2026-12-29T09:01:00.000Z"),
		} as any);

		// 早期侧枝：09:32
		manager.branch(u1);
		manager.appendMessage({
			role: "user",
			content: [{ type: "text", text: "side-branch" }],
			timestamp: Date.parse("2026-12-29T09:32:00.000Z"),
		});

		// 回到主干，09:30 中止后在 09:35 完成压缩
		manager.branch(a1);
		const aborted = manager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "" }],
			stopReason: "aborted",
			timestamp: Date.parse("2026-12-29T09:30:00.000Z"),
		} as any);
		const compactionId = manager.appendCompaction("summary", u1, 264050);
		// 模拟压缩条目时间戳晚于侧枝（09:35 > 09:32）
		const compEntry = manager.getEntry(compactionId) as { timestamp: string };
		compEntry.timestamp = "2026-12-29T09:35:00.000Z";

		// 模拟断连重开校准
		const calibration = calibrateSessionLeaf(manager);
		expect(calibration.changed).toBe(false);
		expect(manager.getLeafId()).toBe(compactionId);
		expect(aborted).not.toBe(compactionId);

		// 后续定时消息从压缩节点续写，上下文应包含新摘要
		const nextId = manager.appendMessage({
			role: "user",
			content: [{ type: "text", text: "scheduled" }],
			timestamp: Date.parse("2026-12-29T11:24:00.000Z"),
		});
		const nextEntry = manager.getEntry(nextId);
		expect(nextEntry?.parentId).toBe(compactionId);
		const ctx = buildSessionContext(manager.getEntries(), nextId);
		expect(ctx.messages.some((m: any) => m.role === "compactionSummary" && m.summary === "summary")).toBe(true);
	});

	it("用户显式切换到历史分支时，尊重该分支而不强制跳到最新压缩节点", () => {
		const entries = [
			{
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: "2026-12-29T09:00:00.000Z",
				message: { role: "user", content: "u1" },
			},
			{
				type: "message",
				id: "a1",
				parentId: "u1",
				timestamp: "2026-12-29T09:01:00.000Z",
				message: { role: "assistant", content: "a1" },
			},
			{
				type: "compaction",
				id: "c1",
				parentId: "a1",
				timestamp: "2026-12-29T09:35:00.000Z",
				summary: "s1",
				firstKeptEntryId: "u1",
				tokensBefore: 1000,
			},
			{
				type: "message",
				id: "u2",
				parentId: "u1",
				timestamp: "2026-12-29T10:00:00.000Z",
				message: { role: "user", content: "explicit" },
			},
		];
		const res = selectBestSessionLeaf(entries, "u2");
		expect(res?.bestLeafId).toBe("u2");
		expect(res?.changed).toBe(false);
	});
});

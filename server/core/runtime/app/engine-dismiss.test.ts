import { describe, expect, it } from "vitest";
import type { ClientRuntime } from "./client-runtime.js";
import { executeDismissConversation } from "./engine-dismiss.js";

const HANDLE = "conv-handle-abc";
const SESSION_FILE = "/agent/sessions/proj/2026-01-01_session-uuid-123.jsonl";
const SESSION_ID = "session-uuid-123";

function makeRuntime(): { rt: ClientRuntime; dismissed: string[] } {
	const dismissed: string[] = [];
	const conv = {
		id: HANDLE,
		phase: "idle",
		meta: { title: "旧会话", cwd: "/repo/proj", sessionFile: SESSION_FILE },
	};
	const registry = {
		has: (id: string) => id === HANDLE,
		get: (id: string) => (id === HANDLE ? conv : undefined),
		list: () => [conv],
		bySessionFile: (f: string) => (f === SESSION_FILE ? conv : undefined),
	};
	const rt = {
		registry,
		options: { sessions: new Map([[HANDLE, { sessionId: SESSION_ID }]]) },
		handlers: () => ({
			dismissConversation: async (id: string) => {
				dismissed.push(id);
			},
		}),
	} as unknown as ClientRuntime;
	return { rt, dismissed };
}

describe("executeDismissConversation · 按 sessionFile 解析会话行 id", () => {
	it("传转录文件路径时解析到驻留句柄并关闭，不报「该对话不存在或已关闭」", async () => {
		const { rt, dismissed } = makeRuntime();
		const sent: unknown[] = [];
		const ok = await executeDismissConversation(
			{
				runtimes: new Map([["client-1", rt]]),
				sockets: new Map(),
				deliverTo: (_cid, msg) => sent.push(msg),
				cleanupOfflineRuntime: () => {},
				notifyExternalRunning: () => {},
			},
			"client-1",
			{ id: SESSION_FILE, withFinishedSubagents: true },
		);
		expect(ok).toBe(true);
		expect(dismissed).toEqual([HANDLE]);
		expect(sent).toHaveLength(0);
	});

	it("按会话 id 也能解析到驻留句柄（侧栏会话行发来的就是 session id）", async () => {
		const { rt, dismissed } = makeRuntime();
		const ok = await executeDismissConversation(
			{
				runtimes: new Map([["client-1", rt]]),
				sockets: new Map(),
				deliverTo: () => {},
				cleanupOfflineRuntime: () => {},
				notifyExternalRunning: () => {},
			},
			"client-1",
			{ id: SESSION_ID },
		);
		expect(ok).toBe(true);
		expect(dismissed).toEqual([HANDLE]);
	});

	it("force 原样传给处理器（「强制全关」要连带关掉子代理）", async () => {
		const { rt, dismissed } = makeRuntime();
		const args: unknown[][] = [];
		rt.handlers = () =>
			({
				dismissConversation: async (...rest: unknown[]) => {
					args.push(rest);
					dismissed.push(String(rest[0]));
				},
			}) as unknown as ReturnType<ClientRuntime["handlers"]>;
		await executeDismissConversation(
			{
				runtimes: new Map([["client-1", rt]]),
				sockets: new Map(),
				deliverTo: () => {},
				cleanupOfflineRuntime: () => {},
				notifyExternalRunning: () => {},
			},
			"client-1",
			{ id: HANDLE, force: true },
		);
		expect(args).toEqual([[HANDLE, undefined, true]]);
	});

	it("完全不存在的 id 仍回 warning 且返回 false", async () => {
		const { rt, dismissed } = makeRuntime();
		const sent: Array<{ type: string }> = [];
		const ok = await executeDismissConversation(
			{
				runtimes: new Map([["client-1", rt]]),
				sockets: new Map(),
				deliverTo: (_cid, msg) => sent.push(msg),
				cleanupOfflineRuntime: () => {},
				notifyExternalRunning: () => {},
			},
			"client-1",
			{ id: "non-existent" },
		);
		expect(ok).toBe(false);
		expect(dismissed).toEqual([]);
		expect(sent[0]?.type).toBe("notice");
	});
});

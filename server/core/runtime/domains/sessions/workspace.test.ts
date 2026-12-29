import { describe, expect, it, vi } from "vitest";
import { Conversation, ConversationRegistry } from "../../kernel/conversation/index.js";
import { createWorkspaceSwitcher } from "./workspace.js";

function makeWorkspaceTestHarness(options?: {
	owner?: { connected?: boolean; isStreaming?: boolean };
	ensure?: (conv: Conversation) => Promise<unknown>;
}) {
	const registry = new ConversationRegistry<Conversation>();
	const origin = "/mock/Q";
	const target = "/mock/P";
	const recentFile = "/mock/P/recent.jsonl";
	let cwd = origin;
	let count = 0;
	const notices: Array<{ level: string; text: string }> = [];

	const createConversation = (init: { cwd: string }) =>
		registry.add(
			new Conversation({
				clientId: "B",
				id: `b-${++count}`,
				kind: "user",
				createdAt: Date.now(),
				...init,
			}),
		);
	registry.activate(createConversation({ cwd }).id);

	const ws = createWorkspaceSwitcher({
		registry,
		sessions: {
			ensure: options?.ensure ?? (async () => ({})),
			close: vi.fn(),
		},
		frames: { flush: vi.fn() },
		createConversation,
		notice: (level, text) => notices.push({ level, text }),
		cwd: () => cwd,
		roots: () => [],
		setWorkspace: (next) => {
			cwd = next;
		},
		host: { resolveTarget: async (path) => ({ cwd: path }) },
		openRecentSession: () => true,
		mostRecentSession: async () => recentFile,
		sessionOwner: () => options?.owner,
	});

	return { ws, registry, notices, getCwd: () => cwd, origin, target, recentFile };
}

describe("createWorkspaceSwitcher (#1265)", () => {
	it("离线空闲客户端持有最近会话时，回退到空白会话并提示，不阻断切换", async () => {
		const ensure = vi.fn(async (conv: Conversation) => {
			expect(conv.meta.sessionFile).toBeUndefined();
			return {};
		});
		const h = makeWorkspaceTestHarness({
			owner: { connected: false, isStreaming: false },
			ensure,
		});

		await h.ws.setCwd(h.target);

		expect(h.getCwd()).toBe(h.target);
		expect(ensure).toHaveBeenCalledTimes(1);
		expect(h.notices.some((n) => n.text.includes("最近会话已占用"))).toBe(true);
	});

	it("预检之后出现 SessionHeldError 竞态时，回退到空白会话并提示", async () => {
		let calls = 0;
		const ensure = vi.fn(async (conv: Conversation) => {
			calls++;
			if (calls === 1) {
				expect(conv.meta.sessionFile).toBe("/mock/P/recent.jsonl");
				const err = new Error("session file is already held by another client");
				err.name = "SessionHeldError";
				throw err;
			}
			expect(conv.meta.sessionFile).toBeUndefined();
			return {};
		});
		const h = makeWorkspaceTestHarness({ ensure });

		await h.ws.setCwd(h.target);

		expect(h.getCwd()).toBe(h.target);
		expect(ensure).toHaveBeenCalledTimes(2);
		expect(h.notices.some((n) => n.text.includes("刚被另一客户端占用"))).toBe(true);
	});

	it("非 SessionHeldError 的一般 I/O 错误仍然抛出并回滚工作目录", async () => {
		const h = makeWorkspaceTestHarness({
			ensure: async () => {
				throw new Error("EACCES: permission denied");
			},
		});

		await expect(h.ws.setCwd(h.target)).rejects.toThrow("EACCES");
		expect(h.getCwd()).toBe(h.origin);
	});

	it("显式传入 openRecent: false 时跳过恢复最近会话", async () => {
		const ensure = vi.fn(async (conv: Conversation) => {
			expect(conv.meta.sessionFile).toBeUndefined();
			return {};
		});
		const h = makeWorkspaceTestHarness({
			owner: { connected: false, isStreaming: false },
			ensure,
		});

		await h.ws.setCwd(h.target, { openRecent: false });

		expect(h.getCwd()).toBe(h.target);
		expect(ensure).toHaveBeenCalledTimes(1);
		expect(h.notices).toHaveLength(0);
	});
});

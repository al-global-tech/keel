import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationRegistry } from "../../kernel/conversation/index.js";
import type { Conversation } from "../../kernel/conversation/index.js";
import { createSessionEntityHandlers } from "./entity.js";

const dirs: string[] = [];

function transcript(header: string): string {
	const dir = mkdtempSync(join(tmpdir(), "keel-entity-"));
	dirs.push(dir);
	const file = join(dir, "transcript.jsonl");
	writeFileSync(file, header);
	return file;
}

function setup() {
	const registry = new ConversationRegistry<Conversation>();
	const rebind = vi.fn(async (request: { cwd: string; sessionFile?: string }) => ({
		conversation: {
			meta: { id: "c-1", sessionFile: request.sessionFile ?? "", cwd: request.cwd },
		} as unknown as Conversation,
	}));
	const progress = vi.fn();
	const notice = vi.fn();
	const noteSessionFile = vi.fn();
	const flush = vi.fn();
	const handlers = createSessionEntityHandlers({
		registry,
		rebind: rebind as never,
		frames: { flush },
		notice,
		progress,
		noteSessionFile,
	});
	return { registry, rebind, progress, notice, noteSessionFile, flush, handlers };
}

function errorCode(progress: ReturnType<typeof vi.fn>): string | undefined {
	const call = progress.mock.calls.find((args) => args[2] === "error");
	return call?.[5];
}

describe("switchSession 的归属目录（#1241）", () => {
	it("header 读得出 cwd 时按它重绑", async () => {
		const s = setup();
		const file = transcript(`${JSON.stringify({ type: "session", cwd: "/repo/b" })}\n`);
		await s.handlers.switchSession(file);
		expect(s.rebind).toHaveBeenCalledWith(expect.objectContaining({ cwd: "/repo/b", sessionFile: file }));
		expect(s.noteSessionFile).toHaveBeenCalledWith(file, "/repo/b");
		expect(s.progress).toHaveBeenCalledWith("session", file, "done", expect.any(String), expect.any(String));
		expect(s.progress.mock.calls.some((args) => args[5])).toBe(false);
	});

	it("header 前导空行也不影响归属（#1241 复现路径）", async () => {
		const s = setup();
		const file = transcript(`\n\n${JSON.stringify({ type: "session", cwd: "/repo/b" })}\n`);
		await s.handlers.switchSession(file);
		expect(s.rebind).toHaveBeenCalledWith(expect.objectContaining({ cwd: "/repo/b" }));
	});

	it("归属读不出来时**不重绑**，只报错并带上 session_cwd_unknown", async () => {
		const s = setup();
		const file = transcript("not json at all\n");
		await s.handlers.switchSession(file);
		expect(s.rebind).not.toHaveBeenCalled();
		expect(s.noteSessionFile).not.toHaveBeenCalled();
		const call = s.progress.mock.calls.find((args) => args[2] === "error");
		expect(call?.[5]).toBe("session_cwd_unknown");
		expect(s.notice).toHaveBeenCalledWith("error", expect.any(String), expect.any(String));
		expect(s.flush).toHaveBeenCalledWith(false);
	});

	it("用户明确选了目录（cwd 覆盖）时按它重绑", async () => {
		const s = setup();
		const file = transcript("not json at all\n");
		await s.handlers.switchSession(file, undefined, undefined, "/repo/picked");
		expect(s.rebind).toHaveBeenCalledWith(expect.objectContaining({ cwd: "/repo/picked", sessionFile: file }));
		expect(s.noteSessionFile).toHaveBeenCalledWith(file, "/repo/picked");
	});

	it("header 读得出时忽略 cwd 覆盖（header 是唯一来源）", async () => {
		const s = setup();
		const file = transcript(`${JSON.stringify({ type: "session", cwd: "/repo/b" })}\n`);
		await s.handlers.switchSession(file, undefined, undefined, "/repo/other");
		expect(s.rebind).toHaveBeenCalledWith(expect.objectContaining({ cwd: "/repo/b" }));
	});

	it("空白 cwd 覆盖不算数", async () => {
		const s = setup();
		const file = transcript("not json at all\n");
		await s.handlers.switchSession(file, undefined, undefined, "   ");
		expect(s.rebind).not.toHaveBeenCalled();
		expect(errorCode(s.progress)).toBe("session_cwd_unknown");
	});
});

afterAll(() => {
	for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

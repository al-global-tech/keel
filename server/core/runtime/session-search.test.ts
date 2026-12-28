import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	findSessionFileBySessionId,
	findSessionFileInRoot,
	ownerCwdOf,
	readCwdFromSessionHeader,
} from "./session-search.js";

const dirs: string[] = [];
afterEach(() => {
	while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("findSessionFileBySessionId", () => {
	it("按 session uuid 在 sessions/<hash>/ 下找到转录文件", async () => {
		const agentDir = mkdtempSync(join(tmpdir(), "keel-sess-"));
		dirs.push(agentDir);
		const bucket = join(agentDir, "sessions", "--repo--app--");
		mkdirSync(bucket, { recursive: true });
		const uuid = "11111111-2222-3333-4444-555555555555";
		const file = join(bucket, `2026-12-24T00-00-00_${uuid}.jsonl`);
		writeFileSync(file, '{"type":"session","cwd":"/repo/app"}\n', "utf8");

		expect(await findSessionFileBySessionId(uuid, agentDir)).toBe(file);
		expect(await findSessionFileBySessionId(uuid.toUpperCase(), agentDir)).toBe(file);
	});

	it("conversationId 或非法 id（含路径分隔符）直接返回 undefined（不扫盘）", async () => {
		const agentDir = mkdtempSync(join(tmpdir(), "keel-sess-"));
		dirs.push(agentDir);
		expect(await findSessionFileBySessionId("c-1", agentDir)).toBeUndefined();
		expect(await findSessionFileBySessionId("../escape", agentDir)).toBeUndefined();
	});

	it("支持 sched-* 会话 id 查找、大小写保留与多文件取最新", async () => {
		const agentDir = mkdtempSync(join(tmpdir(), "keel-sess-"));
		dirs.push(agentDir);
		const bucket = join(agentDir, "sessions", "--repo--app--");
		mkdirSync(bucket, { recursive: true });
		const older = join(bucket, "2026-12-25T00-00-00_sched-task-alpha.jsonl");
		const newer = join(bucket, "2026-12-28T00-00-00_sched-task-alpha.jsonl");
		writeFileSync(older, "{}\n", "utf8");
		writeFileSync(newer, "{}\n", "utf8");
		const future = new Date(Date.now() + 10_000);
		utimesSync(newer, future, future);
		expect(await findSessionFileBySessionId("sched-task-alpha", agentDir)).toBe(newer);
		expect(await findSessionFileInRoot("sched-task-alpha", join(agentDir, "sessions"))).toBe(newer);
		const mixed = join(bucket, "2026-12-28T01-00-00_sched-MyTask.jsonl");
		writeFileSync(mixed, "{}\n", "utf8");
		expect(await findSessionFileBySessionId("sched-MyTask", agentDir)).toBe(mixed);
	});

	it("找不到时返回 undefined", async () => {
		const agentDir = mkdtempSync(join(tmpdir(), "keel-sess-"));
		dirs.push(agentDir);
		expect(await findSessionFileBySessionId("11111111-2222-3333-4444-555555555555", agentDir)).toBeUndefined();
	});
});

describe("readCwdFromSessionHeader", () => {
	const tmp = () => {
		const dir = mkdtempSync(join(tmpdir(), "keel-sess-hdr-"));
		dirs.push(dir);
		return dir;
	};
	const write = (content: string | Buffer) => {
		const file = join(tmp(), "transcript.jsonl");
		writeFileSync(file, content);
		return file;
	};
	const header = (cwd: string, extra: Record<string, unknown> = {}) =>
		JSON.stringify({ type: "session", version: 3, id: "s-1", cwd, ...extra });
	const message = (cwd: string) =>
		JSON.stringify({ type: "message", id: "m-1", message: { role: "user", cwd, content: "hi" } });

	it("正常首行 header 读到 cwd", async () => {
		expect(await readCwdFromSessionHeader(write(`${header("/repo/app")}\n${message("/other")}\n`))).toBe("/repo/app");
	});

	it("跳过前导空行与空白行", async () => {
		const file = write(`\n\n   \n\t\n${header("/repo/app")}\n${message("/other")}\n`);
		expect(await readCwdFromSessionHeader(file)).toBe("/repo/app");
	});

	it("兼容 UTF-8 BOM", async () => {
		expect(await readCwdFromSessionHeader(write(`\uFEFF${header("/repo/app")}\n`))).toBe("/repo/app");
	});

	it("兼容 CRLF 行尾", async () => {
		expect(await readCwdFromSessionHeader(write(`\r\n${header("/repo/app")}\r\n${message("/other")}\r\n`))).toBe(
			"/repo/app",
		);
	});

	it("header 超过 2048 字节仍能解析", async () => {
		const longCwd = `/repo/${"d".repeat(4096)}`;
		const file = write(`${header(longCwd, { note: "x".repeat(4096) })}\n${message("/other")}\n`);
		expect(await readCwdFromSessionHeader(file)).toBe(longCwd);
	});

	it("header 是文件最后一行且没有换行", async () => {
		expect(await readCwdFromSessionHeader(write(header("/repo/app")))).toBe("/repo/app");
	});

	it("坏 JSON / 非对象行返回 null", async () => {
		expect(await readCwdFromSessionHeader(write("{not json\n"))).toBeNull();
		expect(await readCwdFromSessionHeader(write("null\n"))).toBeNull();
	});

	it("首条非空记录不是 session header 时返回 null（不把聊天记录里的 cwd 当归属）", async () => {
		const file = write(`${message("/wrong")}\n${header("/repo/app")}\n`);
		expect(await readCwdFromSessionHeader(file)).toBeNull();
	});

	it("header 缺 cwd / cwd 为空白时返回 null", async () => {
		expect(await readCwdFromSessionHeader(write(`${header("")}\n`))).toBeNull();
		expect(await readCwdFromSessionHeader(write(`${header("   ")}\n`))).toBeNull();
	});

	it("空文件 / 只有空行 / 文件不存在都返回 null", async () => {
		expect(await readCwdFromSessionHeader(write(""))).toBeNull();
		expect(await readCwdFromSessionHeader(write("\n\n\n"))).toBeNull();
		expect(await readCwdFromSessionHeader(join(tmp(), "missing.jsonl"))).toBeNull();
	});
});

describe("ownerCwdOf", () => {
	const file = (content: string) => {
		const dir = mkdtempSync(join(tmpdir(), "keel-owner-"));
		dirs.push(dir);
		const path = join(dir, "transcript.jsonl");
		writeFileSync(path, content);
		return path;
	};

	it("读 header 的 cwd", async () => {
		expect(await ownerCwdOf(file(`${JSON.stringify({ type: "session", cwd: "/repo/app" })}\n`))).toBe("/repo/app");
	});

	it("归属读不出来时返回 null（调用方自己决定怎么办，不猜当前项目）", async () => {
		expect(await ownerCwdOf(file("{broken\n"))).toBeNull();
		expect(await ownerCwdOf(file(""))).toBeNull();
	});
});

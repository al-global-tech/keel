import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, BrowserContext, Page } from "playwright";
import { chromium } from "playwright";
import {
	findChromeExecutable,
	openAuthedPage,
	startIsolatedKeelServer,
	type IsolatedKeelServer,
} from "./browser-e2e-harness.js";
import { startMockOpenAiLlm, type MockOpenAiServer } from "./mock-openai-llm.js";

/**
 * 真实浏览器 + 独立 Keel 进程 + 自包含 Mock LLM 的跨端/流式回归。
 *
 * 默认 `vitest run` 跳过（CI unit job 不构建 `dist/`、也不拉起浏览器）。
 * 运行方式（先构建前端与服务端产物）：
 *   npm run build
 *   KEEL_UI_E2E=1 npx vitest run server/core/conversation/testing/browser-conversation-flows.test.ts
 */
const ENABLED = process.env.KEEL_UI_E2E === "1";

describe.runIf(ENABLED)("浏览器级会话链路（KEEL_UI_E2E=1）", () => {
	let mock: MockOpenAiServer;
	let server: IsolatedKeelServer;
	let browser: Browser;
	let ctx: BrowserContext;
	let page: Page;

	beforeAll(async () => {
		mock = await startMockOpenAiLlm();
		server = await startIsolatedKeelServer({ mockBaseUrl: mock.baseUrl });
		browser = await chromium.launch({
			executablePath: findChromeExecutable(),
			headless: true,
		});
		ctx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
		page = await openAuthedPage(ctx, server);
	}, 90_000);

	afterAll(async () => {
		await browser?.close().catch(() => {});
		if (mock) await mock.close();
		if (server) await server.stop();
	}, 60_000);

	async function ensureModelSelected(target: Page): Promise<void> {
		// 新会话可能显示「选择模型」占位 chip；显式点选底部 Mock GPT 模型项（真实用户操作）。
		const chip = target
			.locator("button.chip:visible")
			.filter({ hasText: /Mock GPT|选择模型/ })
			.last();
		if (await chip.count()) {
			const txt = await chip.innerText();
			if (txt.includes("选择模型")) {
				await chip.click();
				await target.waitForTimeout(400);
				await target.locator("button.dd-item:visible").filter({ hasText: "Mock GPT" }).first().click();
				await target.waitForTimeout(1000);
			}
		}
	}

	async function newChat(): Promise<string> {
		await page.locator("button.lp-new-chat-primary").first().click();
		await page.waitForTimeout(1500);
		await ensureModelSelected(page);
		return page.url();
	}

	async function sendViaUi(text: string, target: Page = page): Promise<void> {
		const ta = target.locator("textarea:visible").first();
		await ta.fill(text);
		await ta.press("Enter");
	}

	it("多标签共享同一会话：跨标签实时同步、同毫秒双发不丢且持久化不丢消息", async () => {
		mock.clear();
		mock.push([{ matchLast: "SEED_SESSION", text: "种子回复 SEED_OK" }]);
		await newChat();
		await sendViaUi("SEED_SESSION 初始化会话");
		await expect.poll(async () => (await page.locator("body").innerText()).includes("SEED_OK")).toBe(true);
		await page.waitForTimeout(1500);
		const sessionHash = "#" + page.url().split("#")[1];
		const page2 = await openAuthedPage(ctx, server, sessionHash);
		try {
			await ensureModelSelected(page2);
			await expect.poll(async () => (await page2.locator("body").innerText()).includes("SEED_OK")).toBe(true);
			mock.push([{ matchLast: "SYNC_FROM_TAB2", text: "端2同步成功 SYNC_OK_222" }]);
			await sendViaUi("SYNC_FROM_TAB2 从标签2发送", page2);
			await expect.poll(async () => (await page.locator("body").innerText()).includes("SYNC_OK_222")).toBe(true);

			// 双标签同一瞬间各发一条：两端最终视图都必须同时包含两条 user 消息
			mock.push([
				{ matchLast: "RACE_ALPHA", text: "回复RACE_ALPHA_OK" },
				{ matchLast: "RACE_BETA", text: "回复RACE_BETA_OK" },
			]);
			await Promise.all([sendViaUi("RACE_ALPHA 标签1同时发送", page), sendViaUi("RACE_BETA 标签2同时发送", page2)]);
			const hasBothInView = async (target: Page) => {
				const t = await target.locator("body").innerText();
				return t.includes("RACE_ALPHA 标签1同时发送") && t.includes("RACE_BETA 标签2同时发送");
			};
			await expect.poll(() => hasBothInView(page), { timeout: 25_000 }).toBe(true);
			await expect.poll(() => hasBothInView(page2), { timeout: 25_000 }).toBe(true);

			// 确定性收口：等本轮回合结束后刷新标签1，两条并发消息仍都在持久化转录里（不丢）。
			await expect
				.poll(async () => !(await page.locator("body").innerText()).includes("工作中"), { timeout: 25_000 })
				.toBe(true);
			await page.reload({ waitUntil: "domcontentloaded" });
			await page.locator("textarea:visible").first().waitFor({ state: "visible" });
			await expect.poll(() => hasBothInView(page), { timeout: 25_000 }).toBe(true);
		} finally {
			await page2.close();
		}
	}, 90_000);

	it("跨标签停止共享流式：标签2 发起长流，标签1 看到增长并点击停止，两端同步中止", async () => {
		await newChat();
		mock.clear();
		mock.push([{ matchLast: "SEED_FOR_STREAM", text: "种子 OK SEED_STREAM_OK" }]);
		await sendViaUi("SEED_FOR_STREAM 初始化");
		await expect
			.poll(
				async () => page.url().includes("#s=") && (await page.locator("body").innerText()).includes("SEED_STREAM_OK"),
			)
			.toBe(true);
		await page.waitForTimeout(800);
		const hash = "#" + page.url().split("#")[1];
		const page2 = await openAuthedPage(ctx, server, hash);
		try {
			await ensureModelSelected(page2);
			await expect.poll(async () => (await page2.locator("body").innerText()).includes("SEED_STREAM_OK")).toBe(true);
			mock.push([{ matchLast: "LONG_SYNC_STREAM", text: "跨端长流开始 " + "段XYZ".repeat(2000), delayMs: 20 }]);
			await sendViaUi("LONG_SYNC_STREAM 从标签2启动长流", page2);
			await expect
				.poll(async () => (await page.locator("body").innerText()).includes("跨端长流开始"), { timeout: 20_000 })
				.toBe(true);
			const stopInTab1 = page
				.locator('button.btn.stop:visible, button.stop:visible, button[title="停止智能体"]:visible')
				.first();
			await expect.poll(async () => await stopInTab1.count(), { timeout: 10_000 }).toBeGreaterThan(0);
			await stopInTab1.click();
			await expect
				.poll(
					async () =>
						(await page2.locator("body").innerText()).includes("已中止本轮") ||
						(await page2.locator("button.stop:visible").count()) === 0,
				)
				.toBe(true);
		} finally {
			await page2.close();
		}
	}, 90_000);

	it("WS 断开并离线期间流式停止增长；恢复网络后重连快照自动补齐全部 token", async () => {
		// 独立 context 注入 WebSocket 实例追踪：Chromium 的 offline 模拟不会中断已建立的 WS，
		// 必须先 offline（阻止自动重连）再显式 close 页面内真实 WebSocket。
		const wsCtx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
		await wsCtx.addInitScript(() => {
			const list: WebSocket[] = [];
			(window as unknown as { __e2eSockets: WebSocket[] }).__e2eSockets = list;
			const OrigWS = window.WebSocket;
			const Wrapped = new Proxy(OrigWS, {
				construct(target, args) {
					const sock = Reflect.construct(target, args) as WebSocket;
					list.push(sock);
					return sock;
				},
			});
			window.WebSocket = Wrapped as unknown as typeof WebSocket;
		});
		const wsPage = await openAuthedPage(wsCtx, server);
		try {
			// 在当前空白会话直接发送（初始 URL 无 #s=，发出后会话 id 写入 URL）
			const mChip = wsPage
				.locator("button.chip:visible")
				.filter({ hasText: /Mock GPT|选择模型/ })
				.last();
			if ((await mChip.count()) && (await mChip.innerText()).includes("选择模型")) {
				await mChip.click();
				await wsPage.waitForTimeout(400);
				await wsPage.locator("button.dd-item:visible").filter({ hasText: "Mock GPT" }).first().click();
				await wsPage.waitForTimeout(800);
			}

			mock.clear();
			const expectedMarkers = 700; // "标记XYZ_" * 700
			mock.push([{ matchLast: "WS_DROP_RECOVERY", text: "断线恢复正文 " + "标记XYZ_".repeat(700), delayMs: 20 }]);

			const ta = wsPage.locator("textarea:visible").first();
			await ta.fill("WS_DROP_RECOVERY 开始流式");
			await ta.press("Enter");

			const countMarkers = async () => ((await wsPage.locator("body").innerText()).match(/标记XYZ_/g) ?? []).length;
			await expect.poll(countMarkers).toBeGreaterThan(5);

			await wsCtx.setOffline(true);
			await wsPage.evaluate(() => {
				const socks = (window as unknown as { __e2eSockets?: WebSocket[] }).__e2eSockets ?? [];
				for (const s of socks) if (s.readyState === WebSocket.OPEN || s.readyState === WebSocket.CONNECTING) s.close();
			});
			// 等所有已追踪 WebSocket 的 OPEN 连接归零（排除关闭握手期在途缓冲帧干扰）
			await expect
				.poll(() =>
					wsPage.evaluate(() => {
						const socks = (window as unknown as { __e2eSockets?: WebSocket[] }).__e2eSockets ?? [];
						return socks.filter((s) => s.readyState === WebSocket.OPEN).length;
					}),
				)
				.toBe(0);
			try {
				await wsPage.waitForTimeout(500);
				const offlineCount = await countMarkers();
				// 断网期间流式不能完成（显著少于服务端生成的全量）
				expect(offlineCount).toBeLessThan(expectedMarkers - 100);
				await wsPage.waitForTimeout(1500);
				expect(await countMarkers()).toBeLessThan(expectedMarkers - 100);
			} finally {
				await wsCtx.setOffline(false);
			}

			// 恢复网络后自动重连，快照补齐全部内容，且最终退出「工作中」状态
			await expect.poll(countMarkers, { timeout: 45_000 }).toBeGreaterThanOrEqual(680);
			await expect
				.poll(async () => !(await wsPage.locator("body").innerText()).includes("工作中"), { timeout: 20_000 })
				.toBe(true);
		} finally {
			await wsCtx.close();
		}
	}, 90_000);

	it("流式期插队与排队顺序：插队先于排队被模型处理，两条消息最终各自成独立 user 消息", async () => {
		await newChat();
		mock.clear();
		mock.push([
			{ matchLast: "SLOW_TEXT_MAIN", text: "主线文本输出开始 " + "流式片段。".repeat(300), delayMs: 25 },
			{ matchLast: "STEER_FAST", text: "插队回复 STEER_OK" },
			{ matchLast: "FOLLOW_LATER", text: "排队回复 FOLLOW_OK" },
		]);
		await sendViaUi("SLOW_TEXT_MAIN 触发慢文本流");
		const ta = page.locator("textarea:visible").first();
		// 先输入排队文本，工作态输入框右侧才会浮现「排队」分片按钮。
		await ta.fill("FOLLOW_LATER 排队消息");
		const queueBtn = page.locator('button[aria-label="排队"]:visible');
		await expect.poll(async () => await queueBtn.count(), { timeout: 10_000 }).toBeGreaterThan(0);
		await queueBtn.first().click();
		await page.waitForTimeout(300);
		await ta.fill("STEER_FAST 插队消息");
		await ta.press("Enter");

		const lastUserText = (r: (typeof mock.requests)[number]) => {
			const users = r.messages.filter((m) => m.role === "user");
			return JSON.stringify(users.length ? users[users.length - 1].content : "");
		};
		await expect
			.poll(() => mock.requests.findIndex((r) => lastUserText(r).includes("STEER_FAST")), { timeout: 30_000 })
			.toBeGreaterThan(0);
		// 插队请求的末条 user 消息只包含 STEER_FAST，不把排队消息提前拼进同一条 user 文本
		const steerReq = mock.requests.find((r) => lastUserText(r).includes("STEER_FAST"));
		expect(lastUserText(steerReq!)).not.toContain("FOLLOW_LATER");
		// 队列排空后 FOLLOW 也在后续模型请求中被处理
		await expect
			.poll(
				() =>
					mock.requests.some((r) =>
						r.messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes("FOLLOW_LATER")),
					),
				{
					timeout: 30_000,
				},
			)
			.toBe(true);
	}, 60_000);

	it("工具执行中插话：不打断正在运行的慢 bash，工具输出回执落盘后插话被继续处理", async () => {
		await newChat();
		mock.clear();
		mock.push([
			{
				matchLast: "TOOL_SLOW_BASH",
				toolCalls: [
					{
						name: "bash",
						arguments: {
							command:
								'node -e "setTimeout(()=>process.stdout.write(String.fromCharCode(84,79,79,76,95,68,79,78,69,95,79,75)), 6000)"',
						},
					},
				],
			},
			{ text: "工具与插话处理完毕 FINAL_DONE" },
		]);
		await sendViaUi("TOOL_SLOW_BASH 运行慢命令");
		// 第一条 LLM 请求发出后模型返回 tool_calls，服务端进入 bash 执行窗口（6s）
		await expect.poll(() => mock.requests.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
		await page.waitForTimeout(800);
		const ta = page.locator("textarea:visible").first();
		await ta.fill("TOOL_DURING_STEER 工具执行期补充");
		await ta.press("Enter");

		await expect
			.poll(
				() =>
					mock.requests.some(
						(r) =>
							r.messages.some((m) => m.role === "tool" && JSON.stringify(m.content).includes("TOOL_DONE_OK")) &&
							r.messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes("TOOL_DURING_STEER")),
					),
				{ timeout: 45_000 },
			)
			.toBe(true);
	}, 90_000);

	it("真实审批弹窗：git reset --hard 触发审批，点拒绝后模型收到拒绝回执且不执行命令", async () => {
		await newChat();
		mock.clear();
		mock.push([
			{
				matchLast: "APPROVAL_GIT_RESET",
				toolCalls: [{ name: "bash", arguments: { command: "git reset --hard HEAD" } }],
			},
			{ text: "拒绝反馈已收到 REJECT_AFTER_APPROVAL_OK" },
		]);
		await sendViaUi("APPROVAL_GIT_RESET 触发审批测试");

		const rejectBtn = page
			.locator("button:visible, [role=button]:visible")
			.filter({ hasText: /^拒绝$/ })
			.first();
		await expect.poll(async () => await rejectBtn.count(), { timeout: 20_000 }).toBe(1);

		// 审批弹窗期间工具尚未执行（没有 tool role 回执）
		expect(mock.requests.some((r) => r.messages.some((m) => m.role === "tool"))).toBe(false);

		await rejectBtn.click();
		await expect
			.poll(async () => (await page.locator("body").innerText()).includes("REJECT_AFTER_APPROVAL_OK"), {
				timeout: 20_000,
			})
			.toBe(true);
		// 命令被拒绝，tool 回执里带有拒绝说明而非 HEAD 移动输出
		const toolMsgs = mock.requests.flatMap((r) => r.messages).filter((m) => m.role === "tool");
		expect(toolMsgs.length).toBeGreaterThan(0);
		expect(JSON.stringify(toolMsgs.map((m) => m.content))).not.toContain("HEAD is now at");
	}, 90_000);
});

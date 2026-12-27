import { expect, test, type Page } from "./fixtures.js";

const MARKER = "流式控制-pw";

type MockLlm = { enqueue: (step: Record<string, unknown>) => void };

async function openApp(page: Page, appUrl: { baseUrl: string }): Promise<void> {
	await page.goto(appUrl.baseUrl);
	await expect(page.locator(".inputbox textarea")).toBeEnabled({ timeout: 20_000 });
}

test.describe("输入框与流式控制", () => {
	test("流式中可停止生成，已吐出的文字留在记录里", async ({ page, appUrl, mockLlm }) => {
		test.setTimeout(180_000);
		mockLlm.enqueue({ match: MARKER, chunks: ["第一段", "第二段", "第三段", "第四段"], delayMs: 900 });
		await openApp(page, appUrl);
		const textarea = page.locator(".inputbox textarea");
		await textarea.fill(MARKER);
		await page.getByRole("button", { name: /发送/ }).click();

		// 已经吐出第一段，还在流式中 → 出现停止按钮。
		await expect(page.locator("[data-chat-transcript]")).toContainText("第一段", { timeout: 30_000 });
		const stop = page.locator(".inputbox .btn.stop");
		await expect(stop).toBeVisible({ timeout: 15_000 });
		await stop.click();

		// 停了以后停止按钮消失、发送按钮回来；后面的段落不再出现。
		await expect(stop).toHaveCount(0, { timeout: 20_000 });
		await expect(page.locator(".inputbox .btn.send")).toBeVisible({ timeout: 10_000 });
		await expect(page.locator("[data-chat-transcript]")).not.toContainText("第四段");
		await expect(page.locator("[data-chat-transcript]")).toContainText("第一段");
	});

	test("流式中排队：等本轮结束后再发（不打断当前回答）", async ({ page, appUrl, mockLlm }) => {
		test.setTimeout(180_000);
		mockLlm.enqueue({ match: MARKER, chunks: ["甲", "乙", "丙"], delayMs: 700 });
		mockLlm.enqueue({ match: "排队补一句-pw", text: "排队回复-pw" });
		await openApp(page, appUrl);
		const textarea = page.locator(".inputbox textarea");
		await textarea.fill(MARKER);
		await page.getByRole("button", { name: /发送/ }).click();

		await textarea.fill("排队补一句-pw");
		await expect(page.locator(".inputbox .split-queue")).toBeVisible({ timeout: 30_000 });
		await page.locator(".inputbox .split-queue").click();

		// 当前这轮照常跑完（没被打断），排队的那句随后才发。
		await expect(page.locator("[data-chat-transcript]")).toContainText("丙", { timeout: 30_000 });
		await expect(page.locator("[data-chat-transcript]")).toContainText("排队回复-pw", { timeout: 40_000 });
	});

	test("流式中插队：立刻插进当前轮，不等本轮结束", async ({ page, appUrl, mockLlm }) => {
		test.setTimeout(180_000);
		mockLlm.enqueue({ match: MARKER, chunks: ["甲", "乙", "丙", "丁"], delayMs: 900 });
		mockLlm.enqueue({ match: "插队一句-pw", text: "插队回复-pw" });
		await openApp(page, appUrl);
		const textarea = page.locator(".inputbox textarea");
		await textarea.fill(MARKER);
		await page.getByRole("button", { name: /发送/ }).click();

		await textarea.fill("插队一句-pw");
		const steer = page.locator(".inputbox .split-steer");
		await expect(steer).toBeVisible({ timeout: 30_000 });
		await steer.click();

		// 插队的消息立刻出现在记录里（本轮还没跑完就已经注入）。
		await expect(page.locator("[data-chat-transcript]")).toContainText("插队一句-pw", { timeout: 20_000 });
		await expect(page.locator("[data-chat-transcript]")).toContainText("插队回复-pw", { timeout: 40_000 });
	});
});

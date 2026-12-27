import { expect, test } from "./fixtures.js";

const PARENT_MARKER = "子代理父对话-pw";
const CHILD_TITLE = "子代理任务-pw";

test.describe("关闭子代理", () => {
	test("关闭已结束子代理后侧栏那一行立刻消失，不用刷新网页", async ({ page, appUrl, mockLlm }) => {
		test.setTimeout(180_000);
		// 父对话第一轮：让模型调 conversation 工具派发一个一次性子代理（内存事实、不落盘）。
		mockLlm.enqueue({
			match: PARENT_MARKER,
			toolCalls: [
				{
					id: "call_sub_1",
					name: "conversation",
					arguments: JSON.stringify({ action: "spawn", prompt: CHILD_TITLE }),
				},
			],
		});
		// 父对话第二轮（工具结果回来后）给一句收尾。
		mockLlm.enqueue({ match: PARENT_MARKER, text: "已派发子代理。" });

		await page.goto(appUrl.baseUrl);
		const textarea = page.locator(".inputbox textarea");
		await expect(textarea).toBeEnabled({ timeout: 20_000 });
		await textarea.fill(PARENT_MARKER);
		const sendBtn = page.getByRole("button", { name: /发送/ });
		await expect(sendBtn).toBeEnabled({ timeout: 15_000 });
		await sendBtn.click();
		await expect(page.locator("[data-chat-transcript]").getByText("已派发子代理。")).toBeVisible({
			timeout: 40_000,
		});

		// 侧栏父行带子代理徽标，子代理那一行默认展开可见。
		const parentRow = page.locator(".lp-row", { hasText: PARENT_MARKER }).first();
		const badge = parentRow.locator(".subagents-toggle-badge");
		const childRow = page.locator(".lp-row", { hasText: CHILD_TITLE }).first();
		await expect(badge).toBeVisible({ timeout: 30_000 });
		await expect(childRow).toBeVisible({ timeout: 20_000 });

		// 右键父行 → 关闭已结束子代理
		await parentRow.click({ button: "right" });
		await page
			.getByRole("menuitem", { name: /关闭已结束子代理/ })
			.first()
			.click();

		// 关键断言：不刷新页面，子代理那一行立刻消失。
		await expect(page.locator(".lp-row", { hasText: CHILD_TITLE })).toHaveCount(0, { timeout: 20_000 });
		await expect(parentRow.locator(".subagents-toggle-badge")).toHaveCount(0, { timeout: 20_000 });
	});
});

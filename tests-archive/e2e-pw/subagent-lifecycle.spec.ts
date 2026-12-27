import { expect, test, type Page } from "./fixtures.js";

const PARENT_MARKER = "子代理父对话-lifecycle";
const CHILD_TITLE = "子代理任务-lifecycle";

/** 用户那一轮在请求体里是 `[{"type":"text","text":"..."}]`，子代理的系统提示里只会出现标题片段。 */
const exactUserTurn = (text: string) => new RegExp(`\\[\\{"type":"text","text":"${text}"\\}\\]`);

type MockLlm = { enqueue: (step: Record<string, unknown>) => void };

/** 让模型派发一个一次性子代理（内存事实、不落盘），并给父对话收尾。 */
function queueSpawn(mockLlm: MockLlm, childStep?: Record<string, unknown>): void {
	mockLlm.enqueue({
		match: exactUserTurn(PARENT_MARKER),
		toolCalls: [
			{
				id: "call_sub_1",
				name: "conversation",
				arguments: JSON.stringify({ action: "spawn", prompt: CHILD_TITLE }),
			},
		],
	});
	mockLlm.enqueue({ match: exactUserTurn(PARENT_MARKER), text: "已派发子代理。" });
	mockLlm.enqueue({ match: exactUserTurn(CHILD_TITLE), ...(childStep ?? { text: "子代理已完成。" }) });
}

async function sendParentTurn(page: Page, appUrl: { baseUrl: string }): Promise<void> {
	await page.goto(appUrl.baseUrl);
	const textarea = page.locator(".inputbox textarea");
	await expect(textarea).toBeEnabled({ timeout: 20_000 });
	await textarea.fill(PARENT_MARKER);
	await page.getByRole("button", { name: /发送/ }).click();
	await expect(page.locator("[data-chat-transcript]").getByText("已派发子代理。")).toBeVisible({ timeout: 40_000 });
}

test.describe("子代理生命周期", () => {
	test("子代理跑完可收口：关闭已结束子代理后行立刻消失，刷新也不复现", async ({ page, appUrl, mockLlm }) => {
		test.setTimeout(180_000);
		queueSpawn(mockLlm);
		await sendParentTurn(page, appUrl);

		const parentRow = page.locator(".lp-row", { hasText: PARENT_MARKER }).first();
		const childRow = page.locator(".lp-row", { hasText: CHILD_TITLE }).first();
		await expect(parentRow.locator(".subagents-toggle-badge")).toBeVisible({ timeout: 30_000 });
		await expect(childRow).toBeVisible({ timeout: 20_000 });

		// 子代理跑完以后行还在，等用户收口。
		await expect(page.locator("[data-chat-transcript]").getByText("子代理已完成。")).toBeVisible({ timeout: 30_000 });

		// 右键父行 → 关闭已结束子代理
		await parentRow.click({ button: "right" });
		await page
			.getByRole("menuitem", { name: /关闭已结束子代理/ })
			.first()
			.click();
		await expect(page.locator(".lp-row", { hasText: CHILD_TITLE })).toHaveCount(0, { timeout: 20_000 });
		await expect(parentRow.locator(".subagents-toggle-badge")).toHaveCount(0, { timeout: 20_000 });

		// 刷新后也不复现。
		await page.reload();
		await expect(page.locator(".lp-row", { hasText: PARENT_MARKER })).toBeVisible({ timeout: 30_000 });
		await expect(page.locator(".lp-row", { hasText: CHILD_TITLE })).toHaveCount(0);
		await expect(
			page.locator(".lp-row", { hasText: PARENT_MARKER }).first().locator(".subagents-toggle-badge"),
		).toHaveCount(0);
	});

	test("父行两步确认里「强制全关」连带把子代理一起关掉", async ({ page, appUrl, mockLlm }) => {
		test.setTimeout(180_000);
		queueSpawn(mockLlm);
		await sendParentTurn(page, appUrl);

		const parentRow = page.locator(".lp-row", { hasText: PARENT_MARKER }).first();
		const childRow = page.locator(".lp-row", { hasText: CHILD_TITLE }).first();
		await expect(parentRow.locator(".subagents-toggle-badge")).toBeVisible({ timeout: 30_000 });
		await expect(childRow).toBeVisible({ timeout: 20_000 });

		// 父行 × 是一步展开确认：强制全关 / 确认移出（含已结束子代理）。
		// 行会被帧重渲染顶掉，直接派发点击，避免可操作性检查卡在「元素被替换」。
		await parentRow.locator(".lp-del:not(.lp-rename)").evaluate((el) => (el as HTMLElement).click());
		await parentRow.locator(".lp-del-opt.danger").evaluate((el) => (el as HTMLElement).click());

		await expect(page.locator(".lp-row", { hasText: CHILD_TITLE })).toHaveCount(0, { timeout: 20_000 });
		// 父对话是落盘的：移出运行列表后历史行还在（「历史记录保留」），但不再带子代理。
		await expect(parentRow.locator(".subagents-toggle-badge")).toHaveCount(0, { timeout: 20_000 });
	});
});

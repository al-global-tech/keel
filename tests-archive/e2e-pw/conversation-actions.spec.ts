import { expect, test, type Page } from "./fixtures.js";

const MARKER = "会话操作-pw";
const REPLY = "会话操作回复-pw";

type MockLlm = { enqueue: (step: Record<string, unknown>) => void };

/** 建一条 pi 对话并拿到助手回复。 */
async function newConversation(page: Page, appUrl: { baseUrl: string }, mockLlm: MockLlm): Promise<void> {
	mockLlm.enqueue({ match: MARKER, text: REPLY });
	await page.goto(appUrl.baseUrl);
	const textarea = page.locator(".inputbox textarea");
	await expect(textarea).toBeEnabled({ timeout: 20_000 });
	await textarea.fill(MARKER);
	await page.getByRole("button", { name: /发送/ }).click();
	await expect(page.locator("[data-chat-transcript]").getByText(REPLY)).toBeVisible({ timeout: 40_000 });
}

async function openMenu(page: Page, marker = MARKER) {
	const row = page.locator(".lp-row", { hasText: marker }).first();
	await row.click({ button: "right" });
	return row;
}

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

test.describe("对话操作", () => {
	test("上下文菜单：复制 ID / 复制链接 / 引用到输入框", async ({ page, appUrl, mockLlm }) => {
		test.setTimeout(180_000);
		await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
		await newConversation(page, appUrl, mockLlm);
		const row = await openMenu(page);

		// 复制 ID
		await page.getByRole("menuitem", { name: "复制 ID" }).click();
		const id = await clipboard(page);
		expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

		// 复制链接（深链里带同一个 id）
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "复制链接" }).click();
		await expect.poll(() => clipboard(page), { timeout: 10_000 }).toContain(id);

		// 引用到输入框
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "引用到输入框" }).click();
		await expect(page.locator(".inputbox textarea")).toHaveValue(/会话引用|@/i, { timeout: 10_000 });
	});

	test("斜杠命令 /tree 打开会话树并列出当前分支", async ({ page, appUrl, mockLlm }) => {
		test.setTimeout(180_000);
		await newConversation(page, appUrl, mockLlm);
		const textarea = page.locator(".inputbox textarea");
		await textarea.fill("/tree");
		await page.getByRole("button", { name: /发送/ }).click();

		await expect(page.locator(".session-tree-backdrop")).toBeVisible({ timeout: 20_000 });
		await expect(page.locator(".session-tree-body")).toContainText(MARKER, { timeout: 20_000 });
		await expect(page.locator(".session-tree-body .session-tree-row").first()).toBeVisible();
	});

	test("斜杠命令 /copy 把整段转录复制到剪贴板", async ({ page, appUrl, mockLlm }) => {
		test.setTimeout(180_000);
		await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
		await newConversation(page, appUrl, mockLlm);
		const textarea = page.locator(".inputbox textarea");
		await textarea.fill("/copy");
		await page.getByRole("button", { name: /发送/ }).click();
		await expect.poll(() => clipboard(page), { timeout: 15_000 }).toContain(REPLY);
	});
});

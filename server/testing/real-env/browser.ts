/**
 * B 档真机：**真浏览器**（Chrome + Playwright）打开真服务页面。
 *
 * 只做「起浏览器 / 开已鉴权页面 / 收尾」这三件事，断言与操作留给用例——
 * 组件不该知道某条旅程要点哪个按钮。
 */
import fs from "node:fs";
// 只依赖**声明的**依赖：`playwright` 本身不在 package.json 里（靠 `@playwright/test` 传递），
// 直接 import `playwright` 是在赌 hoisting；`@playwright/test` 是显式依赖且重导出 chromium。
import { chromium, type Browser, type BrowserContext, type Page } from "@playwright/test";
import type { IsolatedKeelServer } from "./server-process.js";

/**
 * 找可用的 Chrome/Chromium：显式 env（`KEEL_E2E_CHROME` / `CHROME_PATH`）→ playwright 自带 →
 * 系统 Chrome / Edge / Chromium。找不到就抛，别静默 `skip`（静默跳过会让「真机门禁」永远绿）。
 */
export function findChromeExecutable(): string {
	const explicit = process.env.KEEL_E2E_CHROME || process.env.CHROME_PATH;
	if (explicit && fs.existsSync(explicit)) return explicit;

	try {
		const bundled = chromium.executablePath();
		if (bundled && fs.existsSync(bundled)) return bundled;
	} catch {
		// 没装 playwright 自带浏览器：回落到系统浏览器
	}

	const candidates =
		process.platform === "win32"
			? [
					"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
					"C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
					"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
					"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
				]
			: process.platform === "darwin"
				? [
						"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
						"/Applications/Chromium.app/Contents/MacOS/Chromium",
					]
				: ["/usr/bin/google-chrome", "/usr/bin/chromium-browser", "/usr/bin/chromium"];
	for (const c of candidates) if (fs.existsSync(c)) return c;
	throw new Error("未找到可用 Chrome/Chromium，可通过环境变量 KEEL_E2E_CHROME 指定路径");
}

export interface RealBrowser {
	browser: Browser;
	close(): Promise<void>;
}

/** 起一个无头真浏览器（缺 Chrome 直接抛，不做静默 skip）。 */
export async function launchRealBrowser(): Promise<RealBrowser> {
	const browser = await chromium.launch({ executablePath: findChromeExecutable(), headless: true });
	return { browser, close: () => browser.close().catch(() => {}) };
}

/** 浏览器 context 默认视口：够宽以触发桌面三栏布局。 */
export const REAL_BROWSER_VIEWPORT = { width: 1360, height: 860 } as const;

export function newRealContext(browser: Browser, viewport: { width: number; height: number } = REAL_BROWSER_VIEWPORT) {
	return browser.newContext({ viewport });
}

/**
 * 打开带口令的服务页面，等到输入框可见（= 首帧渲染完成、WS 已握手的可操作态）。
 *
 * `hash` 用来直接落到某条会话（`#s=…` 形态与前端 URL 一致，调用方自己拼）。
 */
export async function openAuthedPage(context: BrowserContext, server: IsolatedKeelServer, hash = ""): Promise<Page> {
	const page = await context.newPage();
	context.setDefaultTimeout(15_000);
	await page.goto(`${server.baseUrl}/?token=${server.token}${hash}`, { waitUntil: "domcontentloaded" });
	await page.locator("textarea").first().waitFor({ state: "visible", timeout: 30_000 });
	return page;
}

/** 统一收尾：浏览器先关（否则 context/page 泄漏），再停服务。 */
export async function closeBrowserAndServer(
	browser: Browser | undefined,
	server: IsolatedKeelServer | undefined,
): Promise<void> {
	if (browser) await browser.close().catch(() => {});
	if (server) await server.stop();
}

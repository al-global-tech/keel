/**
 * **真机测试组件**（仓库唯一入口，新写真机用例只 import 这里）。
 *
 * 分两档，按「真到哪一层」选：
 *
 * - **A 档（进程内真实组件）**：`startRealSeat()` —— 真 `UniversalAgentService` / `UniversalSession`
 *   + 可控驱动。不读 `dist/`、不拉浏览器、默认 `npm test` 就跑（秒级）。回归服务端行为首选：
 *   队列落点、提示文案、能力位作用域、回合收口时机、出帧投影。
 * - **B 档（真进程 + 真浏览器）**：`startMockOpenAiLlm()` + `startIsolatedKeelServer()` +
 *   `launchRealBrowser()` / `openAuthedPage()`。读仓库 `dist/` 与 `web/dist/`，需先
 *   `npm run build`，由 `KEEL_E2E=1`（历史名 `KEEL_UI_E2E=1`）开启，默认跳过。
 *
 * 两档共用：`foldServerState()` / `noticeTexts()` / `waitUntil()`（出帧折叠与等待）。
 *
 * 运行方式：
 * ```bash
 * npx vitest run server/universal/turn-delivery.real.test.ts       # A 档：默认就跑
 * npm run build && KEEL_E2E=1 npx vitest run server/core/conversation/testing/browser-conversation-flows.test.ts
 * ```
 * 成文说明：`docs/project-outline.md` §5「测试体系」。
 */
export * from "./env.js";
export * from "./frames.js";
export * from "./seat.js";
export * from "./mock-llm.js";
export * from "./server-process.js";
export * from "./browser.js";

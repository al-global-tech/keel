/**
 * 真机测试的门控与前置检查（**单源**）。
 *
 * 真机测试分两档，「真」的程度不同、门槛也不同：
 *
 * | 档   | 组成                                                      | 需要 `npm run build` | 默认 `npm test` |
 * | ---- | --------------------------------------------------------- | -------------------- | --------------- |
 * | A 档 | 真 `UniversalAgentService` / `UniversalSession` + 可控驱动（`seat.ts`） | 否       | **跑**          |
 * | B 档 | 真 `dist/server/index.js` 进程 + 真 Chrome + Mock LLM（`server-process.ts` / `browser.ts`） | **是** | 跳过 |
 *
 * B 档为什么默认跳过：它读仓库 `dist/`、拉浏览器、单条 10–90s，放默认池会把秒级反馈拖成分钟级，
 * 还会因为 `dist/` 过期给出与被测逻辑无关的假红。开启方式见 `realBrowserGateHint()`。
 */
export const REAL_ENV_ENABLE_FLAG = "KEEL_E2E";
/** 历史名（发版门禁脚本仍在用），与 `KEEL_E2E` 等价。 */
export const REAL_ENV_LEGACY_FLAG = "KEEL_UI_E2E";

/** B 档（真进程 + 真浏览器）是否启用。 */
export function realBrowserEnabled(): boolean {
	return process.env[REAL_ENV_ENABLE_FLAG] === "1" || process.env[REAL_ENV_LEGACY_FLAG] === "1";
}

/** 没启用时给日志/文档用的一句话（`describe.skipIf` 的标题里也用它）。 */
export function realBrowserGateHint(): string {
	return `真机测试未启用：先 \`npm run build\`，再 \`${REAL_ENV_ENABLE_FLAG}=1 npx vitest run <file>\``;
}

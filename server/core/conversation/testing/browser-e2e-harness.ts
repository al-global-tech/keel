import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

export function findChromeExecutable(): string {
	const explicit = process.env.KEEL_E2E_CHROME || process.env.CHROME_PATH;
	if (explicit && fs.existsSync(explicit)) return explicit;

	try {
		const bundled = chromium.executablePath();
		if (bundled && fs.existsSync(bundled)) return bundled;
	} catch {
		// fall back to system Chrome / Edge / Chromium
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

async function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.once("error", reject);
		srv.listen(0, "127.0.0.1", () => {
			const addr = srv.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;
			srv.close(() => resolve(port));
		});
	});
}

export function assertBuiltServerExists(): void {
	const entry = path.join(ROOT, "dist/server/index.js");
	if (!fs.existsSync(entry)) {
		throw new Error(
			"浏览器 E2E 需要先构建服务端产物：请先运行 `npm run build`，再执行 `KEEL_UI_E2E=1 npx vitest run <file>`",
		);
	}
}

export interface IsolatedKeelServer {
	baseUrl: string;
	token: string;
	dataDir: string;
	agentDir: string;
	workDir: string;
	logFile: string;
	stop(): Promise<void>;
}

/** 在 os.tmpdir 下拉起完全隔离的 Keel 服务进程（独立数据/模型目录/动态端口）。 */
export async function startIsolatedKeelServer(opts: {
	mockBaseUrl: string;
	models?: Array<{ id: string; name: string }>;
	providerId?: string;
}): Promise<IsolatedKeelServer> {
	assertBuiltServerExists();
	const providerId = opts.providerId ?? "mock";
	const models = opts.models ?? [{ id: "mock-gpt", name: "Mock GPT" }];
	const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "keel-ui-e2e-"));
	const dataDir = path.join(rootDir, "data");
	const agentDir = path.join(rootDir, "agent");
	const workDir = path.join(rootDir, "work");
	fs.mkdirSync(dataDir, { recursive: true });
	fs.mkdirSync(agentDir, { recursive: true });
	fs.mkdirSync(workDir, { recursive: true });
	fs.writeFileSync(path.join(workDir, "README.md"), "# UI E2E Workspace\n");

	const token = "e2e-token";
	const port = await freePort();
	fs.writeFileSync(
		path.join(agentDir, "auth.json"),
		JSON.stringify({ [providerId]: { type: "api_key", key: "mock-key" } }),
	);
	fs.writeFileSync(
		path.join(agentDir, "models.json"),
		JSON.stringify({
			providers: {
				[providerId]: {
					api: "openai-completions",
					baseUrl: opts.mockBaseUrl,
					apiKey: "mock-key",
					models: models.map((m) => ({ id: m.id, name: m.name, input: ["text"] })),
				},
			},
		}),
	);
	fs.writeFileSync(
		path.join(agentDir, "settings.json"),
		JSON.stringify({ defaultProvider: providerId, defaultModel: models[0].id, defaultProviderId: providerId }),
	);
	// Keel 全局默认模型存在服务端 client-state（`__settings__`），新建草稿会话优先读这里。
	const defaultModelRef = `${providerId}/${models[0].id}`;
	fs.writeFileSync(
		path.join(dataDir, "client-state.json"),
		JSON.stringify({ __settings__: { defaultModel: defaultModelRef, defaultModels: { pi: defaultModelRef } } }),
	);

	const logFile = path.join(dataDir, "server.log");
	const logFd = fs.openSync(logFile, "a");
	const child: ChildProcess = spawn(process.execPath, [path.join(ROOT, "dist/server/index.js"), "--cwd", workDir], {
		cwd: ROOT,
		env: {
			...process.env,
			KEEL_HOST: "127.0.0.1",
			KEEL_PORT: String(port),
			KEEL_DATA_DIR: dataDir,
			PI_CODING_AGENT_DIR: agentDir,
			KEEL_PLUGIN_CATALOG_URL: "off",
			KEEL_SDK: "bundled",
			KEEL_LOCALE: "zh",
			KEEL_TOKEN: token,
		},
		stdio: ["ignore", logFd, logFd],
		windowsHide: true,
	});

	const baseUrl = `http://127.0.0.1:${port}`;
	let stopped = false;
	const stop = async () => {
		if (stopped) return;
		stopped = true;
		if (child.pid && child.exitCode === null) {
			if (process.platform === "win32") {
				const { execFileSync } = await import("node:child_process");
				try {
					execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
				} catch {
					// already exited
				}
			} else {
				try {
					child.kill("SIGKILL");
				} catch {
					// already exited
				}
			}
		}
		fs.closeSync(logFd);
		// Windows 下文件句柄释放稍滞后，重试删除临时目录；失败不阻塞测试退出（系统临时目录自清理）。
		for (let i = 0; i < 5; i++) {
			try {
				fs.rmSync(rootDir, { recursive: true, force: true });
				break;
			} catch {
				await new Promise((r) => setTimeout(r, 300));
			}
		}
	};

	for (let i = 0; i < 120; i++) {
		try {
			const res = await fetch(`${baseUrl}/api/health`);
			if (res.ok) return { baseUrl, token, dataDir, agentDir, workDir, logFile, stop };
		} catch {
			// not ready yet
		}
		if (child.exitCode !== null) {
			const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").slice(-2000) : "";
			await stop();
			throw new Error(`隔离 Keel 服务提前退出（code=${child.exitCode}）：\n${log}`);
		}
		await new Promise((r) => setTimeout(r, 250));
	}
	await stop();
	throw new Error("隔离 Keel 服务启动超时（30s）");
}

export async function openAuthedPage(context: BrowserContext, server: IsolatedKeelServer, hash = ""): Promise<Page> {
	const page = await context.newPage();
	context.setDefaultTimeout(15_000);
	await page.goto(`${server.baseUrl}/?token=${server.token}${hash}`, { waitUntil: "domcontentloaded" });
	await page.locator("textarea").first().waitFor({ state: "visible", timeout: 30_000 });
	return page;
}

export async function closeBrowserAndServer(
	browser: Browser | undefined,
	server: IsolatedKeelServer | undefined,
): Promise<void> {
	if (browser) await browser.close().catch(() => {});
	if (server) await server.stop();
}

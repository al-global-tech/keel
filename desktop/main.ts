import "../shared/hide-console-windows.js";
import {
	DESKTOP_USER_DATA_DIR_NAME,
	LEGACY_DESKTOP_USER_DATA_NAMES,
	migrateLegacyDirSync,
} from "../shared/data-dir.js";
import {
	app,
	BrowserWindow,
	dialog,
	ipcMain,
	Menu,
	nativeImage,
	session,
	shell,
	Tray,
	type IpcMainInvokeEvent,
} from "electron";
import { ElectronChromeExtensions, setSessionPartitionResolver } from "electron-chrome-extensions";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DesktopBrowserHost } from "./browser-host.js";
import { isTemplateTrayIcon, trayIconCandidates } from "./tray-icon.js";
import { DEFAULT_THEME_BACKGROUND } from "../browser/runtime/palette.js";
import {
	BROWSER_EXTENSION_PARTITION,
	type BrowserKernelState,
	type KernelEnvironmentView,
} from "../browser/contracts.js";
import { createHubBrowser } from "./hub-browser.js";
import {
	createMacCancelToken,
	createMacSelfUpdaterAdapter,
	hasAppleDeveloperSignature,
	readFeedUrlFromAppUpdate,
	readGithubRepoFromAppUpdate,
	resolveMacAppBundlePath,
} from "./mac-updater.js";
import { setupPortableMode } from "./portable.js";
import {
	autoUpdaterAdapter,
	createUpdaterController,
	DEFAULT_UPDATER_PREFS,
	resolveUpdaterMode,
	type AutoUpdaterLike,
	type UpdaterCancelToken,
	type UpdaterController,
	type UpdaterModeReason,
	type UpdaterPrefs,
} from "./updater.js";
import {
	buildDesktopLoadUrl,
	DEFAULT_DESKTOP_PORT,
	needsAgentReconnect,
	resolveHealthTimeoutMs,
	waitForHealth,
} from "./startup.js";
import { resolveOrCreateAgentClientId } from "./agent-client-id.js";
import {
	isSameKernel,
	planKernelBoot,
	probeKernel,
	resolveKernelServiceFirst,
	toKernelState,
	type KernelMode,
} from "./kernel-mode.js";
import {
	buildServiceInstallArgs,
	buildServiceLifecycleArgs,
	decideServiceInstall,
	runKernelCli,
	type KernelCliResult,
} from "./kernel-install.js";
import { findRunningKernel } from "../shared/instance-lock.js";
import { findNativeCliExecutable } from "../shared/native-cli-discovery.js";
import { WEB_BUILD_REPAIR_COMMAND, describeWebBuild, resolveWebBuild } from "../shared/web-build.js";
import {
	fetchLatestVersion,
	isLegacyGlobalBinConflict,
	nodeInstallLaunch,
	resolveLaunch,
	planUpgrade,
	readGlobalPackageVersion,
	runCommand,
} from "./kernel-upgrade.js";
import {
	DEFAULT_ASSOCIATION_EXTENSIONS,
	applyRegistryActions,
	collectOpenTargets,
	createRegistryRunner,
	normalizeExtensions,
	planIntegrationActions,
	readIntegrationState,
	reconcileIntegrationSelection,
	refreshStaleRegistration,
	type OpenTargets,
	type SystemIntegrationState,
} from "./system-integration.js";
import {
	buildFailurePointer,
	buildRollbackPointer,
	buildSwitchedPointer,
	describeResolvedRuntime,
	readBundledProtocolVersion,
	readRuntimePointer,
	resolveRuntime,
	RUNTIME_DIRNAME,
	writeRuntimePointerAtomic,
} from "./runtime-store.js";
import { createRuntimeUpdater, type RuntimePlan } from "./runtime-updater.js";
import {
	DEFAULT_RUNTIME_FEED_URL,
	KERNEL_AUTHORITY,
	RUNTIME_PUBLIC_KEY_PEM,
	RUNTIME_SELF_UPDATE_ENABLED,
	SHELL_CAPABILITY_VERSION,
} from "./runtime-config.js";
import {
	authorityCachePath,
	buildAuthorityCache,
	globalKernelEntry,
	pickKernelSource,
	readAuthorityCache,
	type KernelSource,
} from "./kernel-authority.js";
import {
	bundledBashPath,
	describeNodeRuntime,
	envWithNodeOnPath,
	globalKernelRoot,
	nodeInstallGuide,
	parseNpmPrefix,
	readServiceInstallState,
	type ServiceInstallState,
} from "./kernel-env.js";

const portablePaths = setupPortableMode(app);
if (!portablePaths) {
	const appDataDir = app.getPath("appData");
	const targetUserData = join(appDataDir, DESKTOP_USER_DATA_DIR_NAME);
	migrateLegacyDirSync(
		targetUserData,
		LEGACY_DESKTOP_USER_DATA_NAMES.map((name) => join(appDataDir, name)),
		"desktop-userData",
	);
	app.setPath("userData", targetUserData);
}

const here = dirname(fileURLToPath(import.meta.url));

const RUNTIME_ROOT_ENV = "PI_DESKTOP_RUNTIME_ROOT";

let activeRuntimeVersion: string | null = null;

let kernelSource: KernelSource = "bundled";

let globalKernelEntryPath: string | null = null;
const AUTHORITY_LABEL: Record<KernelSource, string> = {
	"global-npm": "全局 npm 包",
	"userdata-runtime": "用户目录运行时",
	bundled: "安装包内置",
};

let bypassRuntimeForThisBoot = false;

function desktopRuntimeRootDir(): string {
	const override = process.env[RUNTIME_ROOT_ENV]?.trim();
	return override || join(app.getPath("userData"), RUNTIME_DIRNAME);
}

function bundledAppRoot(): string {
	return join(here, "..", "..");
}

async function resolveServerEntry(): Promise<string | null> {
	const devEntry = join(here, "..", "server", "index.js");
	const override = process.env[RUNTIME_ROOT_ENV]?.trim();
	const bundledRoot = bundledAppRoot();
	const bundledEntry = join(bundledRoot, "dist", "server", "index.js");

	const bundledAvailable = existsSync(bundledEntry);
	if (bypassRuntimeForThisBoot) {
		activeRuntimeVersion = null;
		console.warn("[desktop] runtime: 本次启动跳过 userData 运行时，直接跑安装包自带的那份");
		if (!app.isPackaged && !override) return devEntry;
		return bundledAvailable ? bundledEntry : null;
	}
	if (!app.isPackaged && !override) {
		activeRuntimeVersion = null;
		kernelSource = "bundled";
		return devEntry;
	}
	const resolved = resolveRuntime({
		runtimeRootDir: desktopRuntimeRootDir(),
		bundledRoot,
		bundledProtocol: await readBundledProtocolVersion(join(bundledRoot, "dist")),
	});
	activeRuntimeVersion = resolved.source === "runtime" ? resolved.version : null;
	console.log(`[desktop] runtime: ${describeResolvedRuntime(resolved)}${override ? ` (${RUNTIME_ROOT_ENV})` : ""}`);

	const globalEntry = await resolveGlobalKernelEntry();
	const picked = pickKernelSource({
		globalEntry,
		runtimeEntry: resolved.source === "runtime" ? resolved.entry : null,

		bundledEntry: bundledAvailable ? (resolved.source === "runtime" ? bundledEntry : resolved.entry) : null,
	});
	if (!picked) {
		console.warn("[desktop] kernel: 找不到任何内核（npm 全局包 / userData 运行时 / 包内自带都没有）");
		return null;
	}
	kernelSource = picked.source;
	if (picked.source === "global-npm") {
		activeRuntimeVersion = null;
		console.log(`[desktop] kernel: 用全局 npm 包当内核（${AUTHORITY_LABEL[picked.source]}）：${picked.entry}`);
	}
	return picked.entry;
}

async function resolveGlobalKernelEntry(): Promise<string | null> {
	if (KERNEL_AUTHORITY !== "npm-global") return null;
	const cachePath = authorityCachePath(app.getPath("userData"));
	const cachedPrefix = readAuthorityCache(readTextFile(cachePath), Date.now());
	if (cachedPrefix) {
		const entry = globalKernelEntry(globalKernelRoot(cachedPrefix));
		if (existsSync(entry)) return rememberGlobalKernel(entry);
	}
	const prefix = await queryNpmGlobalPrefix();
	if (!prefix) return null;
	try {
		mkdirSync(dirname(cachePath), { recursive: true });
		writeFileSync(cachePath, buildAuthorityCache(prefix, Date.now()));
	} catch {}
	const entry = globalKernelEntry(globalKernelRoot(prefix));
	return existsSync(entry) ? rememberGlobalKernel(entry) : null;
}

function rememberGlobalKernel(entry: string): string {
	globalKernelEntryPath = entry;
	return entry;
}

function queryNpmGlobalPrefix(): Promise<string | null> {
	return new Promise((resolve) => {

		const node = findSystemNode();
		const env = node ? envWithNodeOnPath(process.env, node) : process.env;
		const launch = resolveLaunch("npm", ["prefix", "-g"], env);
		execFile(
			launch.file,
			launch.args,
			{ timeout: 5000, windowsHide: true, env, ...launch.options },
			(error, stdout) => {
				resolve(error ? null : parseNpmPrefix(stdout));
			},
		);
	});
}

function readTextFile(path: string): string | null {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return null;
	}
}

function resolveWebDir(): string | null {
	const devWeb = join(here, "..", "..", "web", "dist", "index.html");
	if (!app.isPackaged && !existsSync(join(here, "..", "server", "index.js"))) {
		console.error("✖ 找不到 dist/server/index.js，请先跑 `npm run build`");
		process.exit(1);
	}
	return devWeb;
}

function pickFreePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const s = createServer();
		s.once("error", reject);
		s.listen(0, "127.0.0.1", () => {
			const addr = s.address();
			s.close(() => {
				if (addr && typeof addr === "object") resolve(addr.port);
				else reject(new Error("pickFreePort: bad address"));
			});
		});
	});
}

function isPortFree(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const s = createServer();
		s.once("error", () => resolve(false));
		s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
	});
}

async function resolvePort(preferred?: number | null): Promise<number> {
	if (preferred && (await isPortFree(preferred))) return preferred;
	const want = Number(process.env.KEEL_PORT ?? 0);
	if (want > 0) {
		if (await isPortFree(want)) return want;
		console.warn(`[desktop] KEEL_PORT=${want} 已被占用，改用随机空闲口（不影响在跑的那个 server）`);
		return pickFreePort();
	}
	if (await isPortFree(DEFAULT_DESKTOP_PORT)) {
		return DEFAULT_DESKTOP_PORT;
	}
	console.log(`[desktop] 默认端口 ${DEFAULT_DESKTOP_PORT} 已被占用，改用随机空闲口`);
	return pickFreePort();
}

let serverProc: ChildProcess | null = null;

let serverLifecycle: Promise<unknown> = Promise.resolve();

function enqueueServerStep<T>(step: () => Promise<T>): Promise<T> {
	const run = serverLifecycle.then(step, step);
	serverLifecycle = run.then(
		() => undefined,
		() => undefined,
	);
	return run;
}

let lastServerPort: number | null = null;

let stoppingServer = false;
let mainWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let browserHost: DesktopBrowserHost | null = null;

const OPEN_TARGET_CHANNEL = "pi-desktop:open-file";
const registryRunner = createRegistryRunner();

const startupOpenTargets: OpenTargets = app.isPackaged
	? collectOpenTargets(process.argv, { cwd: process.cwd() })
	: { files: [], urls: [] };
let pendingOpenTargets: OpenTargets = { files: [], urls: [] };
let systemIntegrationWired = false;

interface StoredIntegrationSelection {
	browser: boolean;
	extensions: string[];
}

interface IntegrationSnapshot extends SystemIntegrationState {
	selection: StoredIntegrationSelection;
	canApply: boolean;
}

function systemIntegrationFile(): string {
	return join(app.getPath("userData"), "system-integration.json");
}

function loadIntegrationSelection(): StoredIntegrationSelection {
	try {
		const raw = JSON.parse(readFileSync(systemIntegrationFile(), "utf8")) as Record<string, unknown>;
		const extensions = Array.isArray(raw.extensions)
			? raw.extensions.filter((value): value is string => typeof value === "string")
			: [];
		return { browser: raw.browser === true, extensions: normalizeExtensions(extensions) };
	} catch {
		return { browser: false, extensions: [] };
	}
}

function saveIntegrationSelection(selection: StoredIntegrationSelection): void {
	const file = systemIntegrationFile();
	const tmp = `${file}.tmp`;
	writeFileSync(tmp, `${JSON.stringify({ schemaVersion: 1, ...selection }, null, 2)}\n`, "utf8");
	renameSync(tmp, file);
}

function integrationExePath(): string {
	const portable = process.env.PORTABLE_EXECUTABLE_FILE?.trim();
	return portable && existsSync(portable) ? portable : process.execPath;
}

async function readReconciledIntegration(): Promise<{
	state: SystemIntegrationState;
	selection: StoredIntegrationSelection;
}> {
	const stored = loadIntegrationSelection();
	const extensions = stored.extensions.length ? stored.extensions : DEFAULT_ASSOCIATION_EXTENSIONS;
	const state = await readIntegrationState({
		runner: registryRunner,
		exePath: integrationExePath(),
		extensions,
		platform: process.platform,
		packaged: app.isPackaged,
	});
	return { state, selection: reconcileIntegrationSelection(stored, state) };
}

async function integrationSnapshot(): Promise<IntegrationSnapshot> {
	const { state, selection } = await readReconciledIntegration();
	return { ...state, selection, canApply: state.supported && state.packaged };
}

function queueOpenTargets(targets: OpenTargets): void {
	if (!targets.files.length && !targets.urls.length) return;
	pendingOpenTargets = {
		files: [...new Set([...pendingOpenTargets.files, ...targets.files])],
		urls: [...new Set([...pendingOpenTargets.urls, ...targets.urls])],
	};
	flushOpenTargets();
}

function flushOpenTargets(): void {
	if (!browserHost || !mainWin || mainWin.isDestroyed()) return;
	let { files, urls } = pendingOpenTargets;
	if (!files.length && !urls.length) return;
	if (mainWin.isMinimized()) mainWin.restore();

	if (urls.length) {
		for (const url of urls) {
			try {

				const localFile = url.toLowerCase().startsWith("file://") ? fileURLToPath(url) : "";
				if (localFile) browserHost.browser.createTab("", { localFile });
				else browserHost.browser.createTab(url);
			} catch (error) {
				console.warn("[desktop] 打开链接失败：", error);
			}
		}
		urls = [];

		browserHost.setMode("split");
	}

	const pdfs = files.filter((file) => extname(file).toLowerCase() === ".pdf");
	if (pdfs.length) {
		const failed: string[] = [];
		for (const file of pdfs) {
			try {
				browserHost.browser.createTab("", { localFile: file });
			} catch (error) {
				console.warn("[desktop] 打开 PDF 失败：", error);
				failed.push(file);
			}
		}
		files = files.filter((file) => !pdfs.includes(file) || failed.includes(file));
		if (!files.length) browserHost.setMode("split");
	}

	if (files.length) {

		if (!browserHost.getState().agentReady) {
			pendingOpenTargets = { files, urls: [] };
			return;
		}
		for (const contents of browserHost.trustedContents()) contents.send(OPEN_TARGET_CHANNEL, { files });
		browserHost.setMode("split");
	}
	pendingOpenTargets = { files: [], urls: [] };
}

async function refreshSystemIntegrationOnStartup(): Promise<void> {
	if (process.platform !== "win32" || !app.isPackaged) return;
	const { state, selection } = await readReconciledIntegration();
	if (!state.registered || !state.stale) return;
	if (!selection.browser && selection.extensions.length === 0) return;

	const refreshState: SystemIntegrationState = {
		...state,
		files: state.files.filter((file) => selection.extensions.includes(file.ext)),
	};
	const ok = await refreshStaleRegistration(refreshState, registryRunner, { browser: selection.browser });
	if (!ok) console.warn("[desktop] 刷新系统集成注册失败");
}

function wireSystemIntegration(): void {
	if (systemIntegrationWired) return;
	systemIntegrationWired = true;

	ipcMain.handle("pi-desktop:system-integration-get", async (event) => {
		assertTrustedDesktopRequest(event);
		return await integrationSnapshot();
	});

	ipcMain.handle("pi-desktop:system-integration-apply", async (event, payload: unknown) => {
		assertTrustedDesktopRequest(event);

		if (!app.isPackaged) throw new Error("开发模式不写系统注册表：请先打包");
		const raw = asRecord(payload);
		const next: StoredIntegrationSelection = {
			browser: raw?.browser === true,
			extensions: normalizeExtensions(
				Array.isArray(raw?.extensions)
					? raw.extensions.filter((value): value is string => typeof value === "string")
					: [],
			),
		};

		const { selection: current } = await readReconciledIntegration();
		const result = await applyRegistryActions(
			planIntegrationActions(current, next, integrationExePath()),
			registryRunner,
		);
		if (result.ok) saveIntegrationSelection(next);
		const snapshot = await integrationSnapshot();
		return { ...snapshot, ok: result.ok, error: result.ok ? null : (result.error ?? "注册表写入失败") };
	});

	ipcMain.handle("pi-desktop:system-integration-open-defaults", async (event) => {
		assertTrustedDesktopRequest(event);
		if (process.platform !== "win32") return false;

		await shell.openExternal("ms-settings:defaultapps");
		return true;
	});

	ipcMain.handle("pi-desktop:open-with-system", async (event, target: unknown) => {
		assertTrustedDesktopRequest(event);
		if (typeof target !== "string" || !existsSync(target)) return false;
		return (await shell.openPath(target)) === "";
	});
}

setSessionPartitionResolver((partition) =>
	partition === BROWSER_EXTENSION_PARTITION && browserHost
		? browserHost.browser.session
		: session.fromPartition(partition),
);

function exitOnStartupFailure(code = 1): void {
	try {
		serverProc?.kill();
	} catch {}
	serverProc = null;
	app.exit(code);
}

console.log("[desktop] main started, waiting for app ready…");

async function startServerSidecar(): Promise<string> {
	const override = process.env.KEEL_DESKTOP_URL;
	if (override) {
		if (!app.isPackaged) return override;
		console.warn(`[desktop] 打包版忽略 KEEL_DESKTOP_URL=${override}（仅开发模式允许）`);
	}
	const entry = await resolveServerEntry();
	if (!entry) {

		const message = await markKernelUnavailable();
		throw new Error(message);
	}
	resolveWebDir();
	console.log(`[desktop] server entry: ${entry}`);
	const port = await resolvePort(lastServerPort);
	lastServerPort = port;
	const dataDir = process.env.KEEL_DATA_DIR ?? join(app.getPath("userData"), "data");
	try {
		mkdirSync(dataDir, { recursive: true });
	} catch {}
	console.log(`[desktop] spawning server on 127.0.0.1:${port} (data: ${dataDir})`);
	const sdkHook = join(dirname(entry), "resolve-global-sdk.js");

	const systemNode = kernelSource === "global-npm" ? findSystemNode() : null;
	if (kernelSource === "global-npm" && !systemNode)
		console.warn("[desktop] kernel: 没在 PATH 里找到 node，暂用 Electron 自带运行时（全局包里的原生模块可能加载失败）");
	const nodeBinary = systemNode ?? process.execPath;
	const bundledBash = bundledBashPath(process.resourcesPath, process.platform, existsSync);
	serverProc = spawn(
		nodeBinary,
		[
			...(existsSync(sdkHook) ? ["--import", pathToFileURL(sdkHook).href] : []),
			entry,
			"--host",
			"127.0.0.1",
			"--port",
			String(port),
		],
		{
			env: {
				...process.env,
				...(systemNode ? {} : { ELECTRON_RUN_AS_NODE: "1" }),
				KEEL_HOST: "127.0.0.1",
				KEEL_PORT: String(port),
				KEEL_DATA_DIR: dataDir,

				...(bundledBash ? { KEEL_BUNDLED_BASH: bundledBash } : {}),
			},
			stdio: "inherit",
			windowsHide: true,
		},
	);
	let earlyExitError: Error | null = null;
	serverProc.on("error", (err) => {
		if (stoppingServer) return;
		console.error(`[desktop] server spawn 失败：${err.message}`);
		earlyExitError = new Error(`server spawn 失败：${err.message}`);
		if (!browserHost?.browser.getSettings().agentUrl) browserHost?.setAgentError(err.message);
	});
	serverProc.on("exit", (code, signal) => {
		if (stoppingServer) return;
		console.error(`[desktop] server 提前退出（code=${code} signal=${signal}），请看上方 server 日志`);
		earlyExitError = new Error(`server 提前退出（code=${code} signal=${signal}）`);
		if (!browserHost?.browser.getSettings().agentUrl) browserHost?.setAgentError(earlyExitError.message);
	});
	const url = `http://127.0.0.1:${port}`;
	const timeoutMs = resolveHealthTimeoutMs(process.env);
	try {
		await waitForHealth(url, {
			timeoutMs,
			shouldAbort: () => earlyExitError,
		});
	} catch (error) {

		await recordRuntimeBootFailure();
		throw error;
	}
	sidecarUrl = url;

	browserHost?.setKernelMissing(null);
	browserHost?.setKernelRepair(null);
	browserHost?.setAgentError("");
	console.log(`[desktop] server 就绪：${url}`);
	return url;
}

async function recordRuntimeBootFailure(): Promise<void> {
	if (!activeRuntimeVersion) return;
	const root = desktopRuntimeRootDir();
	const pointer = readRuntimePointer(root);
	if (!pointer || pointer.version !== activeRuntimeVersion) return;
	try {
		await writeRuntimePointerAtomic(root, buildFailurePointer(pointer));
		console.warn(
			`[desktop] 运行时 ${pointer.version} 启动失败，consecutiveFailures=${pointer.consecutiveFailures + 1}`,
		);
	} catch (error) {
		console.warn(`[desktop] 记录启动失败次数失败：${(error as Error).message}`);
	}
}

async function stopServerSidecar(): Promise<void> {
	sidecarUrl = null;
	const proc = serverProc;
	serverProc = null;
	if (!proc) return;
	await new Promise<void>((finish) => {
		let settled = false;
		const done = () => {
			if (settled) return;
			settled = true;
			finish();
		};
		proc.once("exit", done);
		try {
			if (process.platform === "win32" && proc.pid) {

				execFile("taskkill", ["/PID", String(proc.pid), "/T", "/F"], () => {});
			} else {
				proc.kill("SIGTERM");
			}
		} catch {
			done();
		}
		setTimeout(done, 5000).unref?.();
	});
}

async function readHealthVersion(url: string): Promise<string | null> {
	try {
		const response = await fetch(`${url}/api/health`);
		if (!response.ok) return null;
		const body = (await response.json()) as { piVersion?: unknown };
		return typeof body.piVersion === "string" ? body.piVersion.replace(/^v/i, "") : null;
	} catch {
		return null;
	}
}

async function syncAgentUrl(url: string): Promise<void> {
	if (!browserHost) return;
	const target = buildDesktopLoadUrl(url, process.env);
	if (needsAgentReconnect(browserHost.getState(), target)) await browserHost.connectAgent(target, false);
}

async function restartServerSidecar(expectedVersion?: string | null): Promise<string> {
	return await enqueueServerStep(async () => {
		stoppingServer = true;
		try {
			await stopServerSidecar();
		} finally {
			stoppingServer = false;
		}
		const url = await startServerSidecar();
		await syncAgentUrl(url);
		if (expectedVersion) {
			const running = await readHealthVersion(url);
			if (running !== expectedVersion) {
				throw new Error(`运行时版本不符：期望 ${expectedVersion}，健康检查报告 ${running ?? "未知"}`);
			}
		}
		return url;
	});
}

function findSystemNode(): string | null {
	try {
		return (
			findNativeCliExecutable("node", { platform: process.platform, env: process.env, homeDir: homedir() }) ?? null
		);
	} catch {
		return null;
	}
}

let kernelState: BrowserKernelState | null = null;

let sidecarUrl: string | null = null;
let kernelMode: KernelMode = "local";

function kernelModeFor(url: string): KernelMode {
	return sidecarUrl !== null && isSameKernel(url, sidecarUrl) ? "local" : "external";
}

function currentKernelUrl(): string {
	return kernelState?.url ?? browserHost?.getState().agentUrl ?? "";
}

async function verifyAgentBuild(): Promise<{ ok: boolean; message?: string }> {
	const url = currentKernelUrl();
	if (!url) return { ok: true };
	try {
		const response = await fetch(`${url.replace(/\/+$/, "")}/api/health`, {
			signal: AbortSignal.timeout(4000),
		});
		if (!response.ok) return { ok: true };
		const body = (await response.json()) as { web?: { ok?: unknown; missing?: unknown } };
		if (body?.web?.ok !== false) return { ok: true };
		const missing = typeof body.web.missing === "string" ? body.web.missing : "web/dist/index.html";
		return {
			ok: false,
			message: `内核安装不完整：缺少 ${missing}，页面打不开。点「修复内核」重装即可（${WEB_BUILD_REPAIR_COMMAND}）。`,
		};
	} catch {

		return { ok: true };
	}
}

function currentKernelPort(): number | null {
	const url = currentKernelUrl();
	try {
		const parsed = new URL(url);
		return Number(parsed.port) || (parsed.protocol === "https:" ? 443 : 80);
	} catch {
		return null;
	}
}

async function refreshKernelState(
	url: string,
	mode: KernelMode,
	reason?: BrowserKernelState["reason"],
	errorNote?: string,
): Promise<void> {
	const probe = url ? await probeKernel(url) : null;
	kernelMode = mode;
	kernelState = toKernelState({
		decision: { mode, reason: reason ?? (mode === "external" ? "external-reachable" : "no-external-configured") },
		url,
		probe: probe && errorNote && !probe.reachable ? { ...probe, error: probe.error ?? errorNote } : probe,
	});
	browserHost?.setKernelState(kernelState);
}

async function probeSystemNode(): Promise<{ path: string; version: string | null } | null> {
	const path = findSystemNode();
	if (!path) return null;
	return await new Promise((resolvePromise) => {
		execFile(path, ["-v"], { timeout: 5000, windowsHide: true }, (error, stdout) => {
			if (error) return resolvePromise({ path, version: null });
			const version = stdout.trim().replace(/^v/i, "");
			resolvePromise({ path, version: version || null });
		});
	});
}

async function markKernelUnavailable(): Promise<string> {
	const node = await probeSystemNode();
	const nodeOk =
		node !== null &&
		node.version !== null &&
		describeNodeRuntime({ execPath: node.path, nodeVersion: node.version }).ok;
	const message =
		node === null
			? "本机没有可用的内核，也没找到 node：先安装 Node（≥22），再安装内核。"
			: nodeOk
				? `本机没有可用的内核（node v${node.version} 已就绪）：点「安装内核」执行 npm i -g keel-agent。`
				: `本机 node 版本太低（v${node.version ?? "未知"}，需 ≥22）：先升级 Node，再安装内核。`;
	browserHost?.setKernelMissing({ nodeOk, nodeVersion: node?.version ?? null, platform: process.platform });
	browserHost?.setAgentError(message);
	return message;
}

async function startKernel(): Promise<void> {
	const saved = (browserHost?.browser.getSettings().agentUrl ?? "").trim();
	const savedProbe = saved ? await probeKernel(saved) : null;
	if (saved && savedProbe?.reachable) {
		console.log(`[desktop] kernel: 复用配置的内核 ${saved}（本次不启动本地 sidecar）`);
		await switchAgentTo(saved, "external", "external-reachable");
		return;
	}
	if (saved) console.warn(`[desktop] kernel: 配置的内核不可达（${savedProbe?.error ?? "未知原因"}）`);

	const adopted = await adoptLockedKernel();
	if (adopted) {
		console.log(`[desktop] kernel: 直接复用数据目录里已在内核（${adopted}）`);
		await switchAgentTo(adopted, "external", "external-reachable");
		return;
	}

	const entry = await resolveServerEntry();
	const node = kernelNodeRuntime();
	const plan = planKernelBoot({
		configuredUrl: saved || null,
		configuredProbe: savedProbe,
		adoptedUrl: null,
		defaultPortUrl: await probeDefaultPortKernel(),
		serviceFirst: resolveKernelServiceFirst({ packaged: app.isPackaged, env: process.env }),
		platform: process.platform,
		serviceInstalled: kernelServiceInstallState(),
		globalKernelAvailable: (await resolveGlobalKernelEntry()) !== null,
		node: { found: findSystemNode() !== null, ok: node.ok },
		ephemeralKernelAvailable: entry !== null,
	});
	console.log(`[desktop] kernel: plan=${plan.kind}${reasonOf(plan)}`);

	if (plan.kind === "connect") {
		await switchAgentTo(plan.url, "external", "external-reachable");
		return;
	}
	if (plan.kind === "provision-service") {
		const provisioned = await provisionKernelService({ action: plan.action, stopEphemeral: true });
		if (provisioned.ok) return;
		console.warn(`[desktop] kernel: 后台服务没装成（${provisioned.message}），本次先用临时内核`);
	}
	if (plan.kind === "install-node" || plan.kind === "install-kernel") {
		throw new Error(await markKernelUnavailable());
	}

	if (!entry) throw new Error(await markKernelUnavailable());
	const url = await enqueueServerStep(() => startServerSidecar());
	await switchAgentTo(url, "local", saved ? "external-unreachable" : "no-external-configured");
}

function reasonOf(plan: ReturnType<typeof planKernelBoot>): string {
	return "reason" in plan ? ` (${plan.reason})` : "";
}

async function probeDefaultPortKernel(): Promise<string | null> {
	const url = `http://127.0.0.1:${DEFAULT_DESKTOP_PORT}`;
	const probe = await probeKernel(url);
	return probe.reachable ? url : null;
}

function kernelServiceInstallState(): ServiceInstallState {
	return readServiceInstallState({ platform: process.platform, env: process.env, home: homedir(), exists: existsSync });
}

async function switchAgentTo(url: string, mode: KernelMode, reason: BrowserKernelState["reason"]): Promise<void> {
	const target = buildDesktopLoadUrl(url, process.env);
	if (browserHost && needsAgentReconnect(browserHost.getState(), target)) {
		await browserHost.connectAgent(target, false);
	}
	await refreshKernelState(target, mode, reason);
}

async function adoptLockedKernel(): Promise<string | null> {
	const running = await findRunningKernel(currentKernelDataDir());
	return running?.url ?? null;
}

function resolveKernelPkgRoot(): string {

	if (kernelSource === "global-npm" && globalKernelEntryPath) return join(globalKernelEntryPath, "..", "..", "..");
	const candidates: string[] = [];
	if (activeRuntimeVersion) candidates.push(join(desktopRuntimeRootDir(), activeRuntimeVersion));
	candidates.push(bundledAppRoot());
	for (const root of candidates) {
		if (existsSync(join(root, "bin", "keel.mjs"))) return root;
	}
	return candidates[candidates.length - 1] ?? bundledAppRoot();
}

function currentKernelDataDir(): string {
	return process.env.KEEL_DATA_DIR ?? join(app.getPath("userData"), "data");
}

function currentKernelCwd(): string {
	return homedir();
}

async function installKernelService(): Promise<{ ok: boolean; message: string }> {
	const decision = decideServiceInstall({
		mode: kernelMode,
		supervisor: kernelState?.supervisor ?? null,
		serviceName: kernelState?.serviceName ?? null,
		platform: process.platform,
	});
	if (decision.kind === "already")
		return {
			ok: true,
			message: `已由 ${decision.supervisor} 托管（${decision.serviceName ?? "keel"}），无需重复安装`,
		};
	if (decision.kind === "terminal")
		return { ok: false, message: `Linux 安装系统服务需要超级权限，请在终端执行：${decision.command}` };
	if (decision.kind === "foreign")
		return {
			ok: false,
			message:
				"当前连的内核不是本机装的：本机不知道它的数据目录，装服务只会装出一份空数据。请到内核所在机器执行 keel server install",
		};

	if (kernelSource !== "global-npm" && !activeRuntimeVersion)
		return {
			ok: false,
			message:
				"当前内核是安装包里自带的那份：装成服务会钉死在安装目录，应用一升级就失效。先点「升级内核」装好全局 npm 包，再装服务。",
		};
	const wasLocal = kernelMode === "local";
	const result = await provisionKernelService({ action: "install", stopEphemeral: true });
	if (result.ok) return result;

	if (wasLocal) {
		try {
			const url = await enqueueServerStep(() => startServerSidecar());
			await switchAgentTo(url, "local", "no-external-configured");
		} catch (error) {
			console.error("[desktop] 安装失败后回退本地内核也失败了：", error);
		}
	}
	return result;
}

async function provisionKernelService(options: {
	action: "start" | "install";
	stopEphemeral?: boolean;
}): Promise<{ ok: boolean; message: string }> {
	const node = kernelNodeRuntime();
	if (!node.ok)
		return {
			ok: false,
			message: `本机 node 版本太低（v${node.version}，需 ≥22）：${nodeInstallGuide(process.platform).command}`,
		};
	const port = await resolvePort(currentKernelPort() ?? lastServerPort ?? null);
	const dataDir = currentKernelDataDir();
	const cwd = currentKernelCwd();
	const url = `http://127.0.0.1:${port}`;
	const pkgRoot = resolveKernelPkgRoot();

	try {
		mkdirSync(dataDir, { recursive: true });
		mkdirSync(cwd, { recursive: true });
	} catch {}
	if (options.stopEphemeral) {

		stoppingServer = true;
		try {
			await stopServerSidecar();
		} finally {
			stoppingServer = false;
		}
	}
	const output: string[] = [];
	const runStep = async (args: string[]): Promise<KernelCliResult> => {

		const result = await runKernelCli(args, { pkgRoot, nodePath: node.path });
		output.push([result.stdout.trim(), result.stderr.trim()].filter(Boolean).join("\n"));
		return result;
	};
	const summarize = (fallback: string): string => (output.join("\n").trim() || fallback).slice(-2000);

	if (options.action === "start") {
		const started = await runStep(
			buildServiceLifecycleArgs("start", { name: kernelState?.serviceName ?? null, dataDir, port }),
		);
		if (started.code === 0 && (await waitForKernelHealth(url, 8000)))
			return await handOverToService(url, summarize(`内核已在 ${url} 就绪`));
		console.warn("[desktop] kernel: 已有服务配置但起不来，重装一遍服务组件");
	}
	const installed = await runStep(
		buildServiceInstallArgs({ port, dataDir, cwd, engine: process.env.KEEL_ENGINE ?? null }),
	);
	if (installed.code !== 0) return { ok: false, message: summarize(`安装失败（退出码 ${installed.code}）`) };
	if (!(await waitForKernelHealth(url, resolveHealthTimeoutMs(process.env))))
		return { ok: false, message: `服务已安装但没在 ${url} 就绪\n${summarize("")}` };
	return await handOverToService(url, summarize(`内核已由系统托管：${url}`));
}

async function waitForKernelHealth(url: string, timeoutMs: number): Promise<boolean> {
	try {
		await waitForHealth(url, { timeoutMs });
		return true;
	} catch {
		return false;
	}
}

async function handOverToService(url: string, message: string): Promise<{ ok: boolean; message: string }> {
	const settings = browserHost?.browser.getSettings();
	if (browserHost && settings && settings.agentUrl !== url)
		browserHost.browser.saveSettings({ ...settings, agentUrl: url });
	browserHost?.setKernelMissing(null);
	browserHost?.setKernelRepair(null);
	await switchAgentTo(url, "external", "external-reachable");
	return { ok: true, message };
}

function kernelNodeRuntime() {
	const systemNode = findSystemNode();
	const info = describeNodeRuntime({ execPath: process.execPath, nodeVersion: process.versions.node });
	return systemNode ? { ...info, path: systemNode } : info;
}

async function readKernelEnvironment(): Promise<KernelEnvironmentView> {
	const node = kernelNodeRuntime();
	const prefix = await currentNpmPrefix();
	const globalRoot = prefix ? globalKernelRoot(prefix) : null;
	const installed = globalRoot ? readGlobalPackageVersion(globalRoot) : null;
	const latest = await fetchLatestVersion({});
	const plan = planUpgrade({ current: installed, latest });
	const guide = nodeInstallGuide(process.platform);
	return {
		node: { ok: node.ok, version: node.version },
		global: {
			installed: installed !== null,
			...(installed ? { version: installed } : {}),
			...(latest ? { latest } : {}),
			upgradeCommand: "npm i -g keel-agent@latest",
			canUpgrade: plan.kind === "upgrade",
		},
		service: {
			state: kernelServiceInstallState(),
		},
		nodeInstall: { command: guide.command, url: guide.url, canRun: nodeInstallLaunch(process.platform) !== null },
	};
}

async function installedPackageWebBuild() {
	const prefix = await currentNpmPrefix();
	const root = prefix ? globalKernelRoot(prefix) : null;
	if (!root) return null;
	return resolveWebBuild(join(root, "web", "dist"));
}

async function currentNpmPrefix(): Promise<string | null> {
	const cached = readAuthorityCache(readTextFile(authorityCachePath(app.getPath("userData"))), Date.now());
	if (cached) return cached;
	const prefix = await queryNpmGlobalPrefix();
	if (prefix) {
		try {
			writeFileSync(authorityCachePath(app.getPath("userData")), buildAuthorityCache(prefix, Date.now()));
		} catch {}
	}
	return prefix;
}

async function upgradeKernel(): Promise<{ ok: boolean; message: string }> {
	const node = findSystemNode();

	const cmdEnv = node ? envWithNodeOnPath(process.env, node) : process.env;
	let result = await runCommand("npm", ["i", "-g", "keel-agent@latest"], {
		timeoutMs: 300_000,
		env: cmdEnv,
	});
	let output = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join("\n").slice(-2000);
	if (result.code !== 0 && isLegacyGlobalBinConflict(output)) {
		console.log("[desktop] kernel: 检测到旧版 pi-web-ui 全局命令冲突，自动卸载 pi-web-ui 后重试");
		await runCommand("npm", ["uninstall", "-g", "pi-web-ui"], { timeoutMs: 120_000, env: cmdEnv });
		result = await runCommand("npm", ["i", "-g", "keel-agent@latest"], {
			timeoutMs: 300_000,
			env: cmdEnv,
		});
		output = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join("\n").slice(-2000);
	}
	if (result.code !== 0)
		return {
			ok: false,
			message: result.timedOut ? `升级超时（npm 仍在跑？）\n${output}` : output || `升级失败（退出码 ${result.code}）`,
		};

	if (await resolveGlobalKernelEntry()) kernelSource = "global-npm";

	const installedWebBuild = await installedPackageWebBuild();
	if (installedWebBuild && !installedWebBuild.ok)
		return {
			ok: false,
			message:
				`已下载，但装出来的包不完整（${describeWebBuild(installedWebBuild)}）。请重试，或手动执行 ${WEB_BUILD_REPAIR_COMMAND}。\n${output}`.slice(
					-2000,
				),
		};
	const decision = decideServiceInstall({
		mode: kernelMode,
		supervisor: kernelState?.supervisor ?? null,
		serviceName: kernelState?.serviceName ?? null,
		platform: process.platform,
	});
	if (decision.kind === "terminal")
		return { ok: true, message: `已升级；Linux 上请再执行：${decision.command}\n${output}` };
	if (decision.kind === "foreign")
		return { ok: true, message: `已升级本机内核（当前连的是外部内核，未接管它）\n${output}` };
	const provisioned = await provisionKernelService({ action: "install", stopEphemeral: true });
	return provisioned.ok
		? {
				ok: true,
				message: `已升级并装成后台服务（关掉桌面端也会继续跑）\n${provisioned.message}\n${output}`.slice(-2000),
			}
		: { ok: false, message: `已升级，但装成后台服务失败：${provisioned.message}` };
}

async function installNodeRuntime(): Promise<{ ok: boolean; message: string }> {
	const launch = nodeInstallLaunch(process.platform);
	const guide = nodeInstallGuide(process.platform);
	if (!launch) return { ok: false, message: `自带的 bun 不足以运行全局包，请先在终端执行：${guide.command}` };
	const result = await runCommand(launch.command, launch.args, { timeoutMs: 600_000 });
	const output = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join("\n").slice(-2000);
	if (result.code !== 0)
		return {
			ok: false,
			message: result.timedOut
				? `安装超时\n${output}`
				: `${output || `安装失败（退出码 ${result.code}）`}\n也可以手动执行：${guide.command}`,
		};
	return { ok: true, message: `node 已安装，重开桌面应用即可用全局包内核\n${output}` };
}

async function restartKernel(): Promise<{ ok: boolean; message: string }> {
	if (kernelMode === "external") {
		const result = await runKernelCli(
			buildServiceLifecycleArgs("restart", {
				name: kernelState?.serviceName ?? null,
				dataDir: currentKernelDataDir(),
				port: currentKernelPort(),
			}),
			{ pkgRoot: resolveKernelPkgRoot() },
		);
		const message = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join("\n").slice(-2000);
		if (result.code !== 0) return { ok: false, message: message || `重启失败（退出码 ${result.code}）` };
		await refreshKernelState(currentKernelUrl(), "external");
		return { ok: true, message };
	}
	try {
		const url = await restartServerSidecar();
		await refreshKernelState(url, "local");
		return { ok: true, message: "本地内核已重启" };
	} catch (error) {
		return { ok: false, message: (error as Error).message };
	}
}

async function applyRuntimeSwitch(plan: RuntimePlan): Promise<void> {
	const root = desktopRuntimeRootDir();
	const previous = readRuntimePointer(root);
	await writeRuntimePointerAtomic(
		root,
		buildSwitchedPointer(previous, {
			version: plan.version,
			protocol: plan.protocol,
			nativesVersion: plan.nativesVersion,
		}),
	);
	try {
		await restartServerSidecar(plan.version);
	} catch (error) {
		const current = readRuntimePointer(root);
		const rollback = current ? buildRollbackPointer(current) : null;
		if (rollback) {
			console.warn(
				`[desktop] 运行时 ${plan.version} 未通过健康检查，回滚到 ${rollback.version}：${(error as Error).message}`,
			);
			try {
				await writeRuntimePointerAtomic(root, rollback);
				await restartServerSidecar(rollback.version);
			} catch (rollbackError) {
				console.error(`[desktop] 回滚也失败了：${(rollbackError as Error).message}`);
			}
		}
		throw error;
	}
}

async function createWindow(): Promise<void> {
	mainWin = new BrowserWindow({
		title: "keel",
		width: 1280,
		height: 860,
		minWidth: 800,
		minHeight: 600,
		autoHideMenuBar: true,

		backgroundColor: DEFAULT_THEME_BACKGROUND,
		titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
		trafficLightPosition: process.platform === "darwin" ? { x: 12, y: 15 } : undefined,
		webPreferences: {
			preload: join(here, "preload.cjs"),
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
		},
	});
	const assetsDir = join(here, "..", "browser", "renderer");

	ElectronChromeExtensions.handleCRXProtocol(session.defaultSession);
	browserHost = new DesktopBrowserHost(mainWin, {
		assetsDir,
		browserPreload: join(here, "..", "browser", "preload.cjs"),
		agentPreload: join(here, "preload.cjs"),
		agentClientId: resolveOrCreateAgentClientId(app.getPath("userData")),
		dataDir: join(app.getPath("userData"), "browser"),

		onAgentReady: () => flushOpenTargets(),

		probeAgentBuild: verifyAgentBuild,
	});

	browserHost.setKernelBridge({
		refresh: async () => {
			const url = browserHost?.getState().agentUrl || currentKernelUrl();
			await refreshKernelState(url, kernelModeFor(url));
			return kernelState ?? undefined;
		},
		install: installKernelService,
		restart: restartKernel,
		environment: readKernelEnvironment,
		upgrade: upgradeKernel,
		installNode: installNodeRuntime,
	});
	const openHub = createHubBrowser();
	ipcMain.removeHandler("pi-desktop:open-hub");
	ipcMain.handle("pi-desktop:open-hub", (event, target: unknown) => {
		assertTrustedDesktopRequest(event);
		if (typeof target !== "string") throw new Error("Invalid device center URL");
		return openHub(target);
	});
	mainWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	mainWin.webContents.on("will-navigate", (event) => event.preventDefault());
	mainWin.webContents.on("before-input-event", (event, input) => {
		if (browserHost?.forwardAgentShortcut(input)) event.preventDefault();
	});
	await mainWin.loadFile(join(assetsDir, "shell.html"));
	const savedAgent = browserHost.browser.getSettings().agentUrl;
	if (savedAgent)
		void browserHost
			.connectAgent(savedAgent, false)
			.catch((error: unknown) => console.warn("[desktop] saved Agent unavailable:", error));
	mainWin.on("enter-full-screen", () => {
		broadcastDesktop("pi-desktop:full-screen-change", true);
	});
	mainWin.on("leave-full-screen", () => {
		broadcastDesktop("pi-desktop:full-screen-change", false);
	});
	mainWin.on("maximize", () => {
		broadcastDesktop("pi-desktop:window-maximized-change", true);
	});
	mainWin.on("unmaximize", () => {
		broadcastDesktop("pi-desktop:window-maximized-change", false);
	});

	mainWin.on("always-on-top-changed", (_event, onTop) => {
		broadcastDesktop("pi-desktop:window-always-on-top-change", onTop);
	});
	mainWin.on("close", (event) => {
		if (!isQuitting) {
			event.preventDefault();
			mainWin?.hide();
		}
	});
	mainWin.on("closed", () => {
		browserHost?.dispose();
		browserHost = null;
		mainWin = null;
	});
}

function showMainWindow(): void {
	if (mainWin && !mainWin.isDestroyed()) {
		if (mainWin.isMinimized()) mainWin.restore();
		mainWin.show();
		mainWin.focus();
		return;
	}
	void createWindow();
}

function resolveTrayIcon(): Electron.NativeImage {
	for (const path of trayIconCandidates(process.platform, process.resourcesPath, here)) {
		if (!existsSync(path)) continue;
		const img = nativeImage.createFromPath(path);
		if (img.isEmpty()) continue;

		if (isTemplateTrayIcon(path)) img.setTemplateImage(true);
		return process.platform === "darwin" ? img : img.resize({ width: 18, height: 18 });
	}

	console.error("[desktop] tray icon missing: resources/tray 里没有托盘图标");
	return nativeImage.createEmpty();
}

function ensureTray(): void {
	if (tray) return;
	tray = new Tray(resolveTrayIcon());
	tray.setToolTip("keel");
	tray.setContextMenu(
		Menu.buildFromTemplate([
			{ label: "打开主窗口 / Show Window", click: () => showMainWindow() },
			{ type: "separator" },
			{
				label: "退出 / Quit",
				click: () => {
					isQuitting = true;
					app.quit();
				},
			},
		]),
	);
	tray.on("click", () => showMainWindow());
}

if (!app.requestSingleInstanceLock()) {

	void app.whenReady().then(() => app.quit());
} else {
	app.on("second-instance", (_event, argv, workingDirectory) => {
		if (mainWin) {
			showMainWindow();
		}

		queueOpenTargets(collectOpenTargets(argv, { cwd: workingDirectory || process.cwd() }));
	});

	void app.whenReady().then(async () => {
		console.log("[desktop] app ready");
		try {
			wireWindowControls();
			wireSystemIntegration();
			ensureTray();
			await createWindow();

			if (startupOpenTargets.files.length || startupOpenTargets.urls.length) queueOpenTargets(startupOpenTargets);

			flushOpenTargets();
			void refreshSystemIntegrationOnStartup();
			void startKernel().catch(async (error: unknown) => {
				console.error("[desktop] Agent startup failed; browser remains available:", error);

				if (activeRuntimeVersion && !bypassRuntimeForThisBoot) {
					bypassRuntimeForThisBoot = true;
					try {
						const url = await enqueueServerStep(() => startServerSidecar());
						await syncAgentUrl(url);
						await refreshKernelState(url, "local");
						return;
					} catch (fallbackError) {
						console.error("[desktop] 退回安装包内运行时也失败了：", fallbackError);
					}
				}
				if (!browserHost?.browser.getSettings().agentUrl)
					browserHost?.setAgentError(error instanceof Error ? error.message : String(error));
			});
			void wireAutoUpdater().catch((error: unknown) => console.warn("[desktop] updater unavailable:", error));
		} catch (err) {
			console.error("✖ 桌面版启动失败：", err);
			exitOnStartupFailure(1);
		}
	});
}

app.on("before-quit", () => {
	isQuitting = true;
});
app.on("window-all-closed", () => {
	if (process.platform !== "darwin" && isQuitting) app.quit();
});
app.on("activate", () => {
	showMainWindow();
});
app.on("will-quit", () => {
	tray?.destroy();
	tray = null;
	updater?.dispose();
	updater = null;
	serverProc?.kill();
	serverProc = null;
});

function assertTrustedDesktopRequest(event: IpcMainInvokeEvent): void {
	if (event.senderFrame !== event.sender.mainFrame || !browserHost?.isTrustedContents(event.sender))
		throw new Error("Untrusted desktop request");
}

function broadcastDesktop(channel: string, value: unknown): void {
	for (const contents of browserHost?.trustedContents() ?? []) contents.send(channel, value);
}

let windowControlsWired = false;
function wireWindowControls(): void {
	if (windowControlsWired) return;
	windowControlsWired = true;

	ipcMain.handle("pi-desktop:window-minimize", (event) => {
		assertTrustedDesktopRequest(event);
		if (mainWin && !mainWin.isDestroyed()) {
			mainWin.minimize();
			return true;
		}
		return false;
	});

	ipcMain.handle("pi-desktop:window-toggle-maximize", (event) => {
		assertTrustedDesktopRequest(event);
		if (mainWin && !mainWin.isDestroyed()) {
			if (mainWin.isMaximized()) {
				mainWin.unmaximize();
			} else {
				mainWin.maximize();
			}
			return true;
		}
		return false;
	});

	ipcMain.handle("pi-desktop:window-close", (event) => {
		assertTrustedDesktopRequest(event);
		if (mainWin && !mainWin.isDestroyed()) {
			mainWin.close();
			return true;
		}
		return false;
	});

	ipcMain.handle("pi-desktop:window-is-maximized", (event) => {
		assertTrustedDesktopRequest(event);
		if (mainWin && !mainWin.isDestroyed()) {
			return mainWin.isMaximized();
		}
		return false;
	});

	ipcMain.handle("pi-desktop:window-toggle-always-on-top", (event) => {
		assertTrustedDesktopRequest(event);
		if (mainWin && !mainWin.isDestroyed()) {

			mainWin.setAlwaysOnTop(!mainWin.isAlwaysOnTop());
			return mainWin.isAlwaysOnTop();
		}
		return false;
	});

	ipcMain.handle("pi-desktop:window-is-always-on-top", (event) => {
		assertTrustedDesktopRequest(event);
		if (mainWin && !mainWin.isDestroyed()) {
			return mainWin.isAlwaysOnTop();
		}
		return false;
	});

	ipcMain.handle("pi-desktop:set-title-bar-overlay", (event, opts: { color?: string; symbolColor?: string }) => {
		assertTrustedDesktopRequest(event);
		if (!mainWin || process.platform === "darwin") return false;
		try {
			if (typeof mainWin.setTitleBarOverlay === "function") {
				mainWin.setTitleBarOverlay(opts);
				return true;
			}
		} catch (err) {
			console.warn(`[desktop] setTitleBarOverlay 失败：${(err as Error).message}`);
		}
		return false;
	});
}

const UPDATER_EVENT_CHANNEL = "pi-desktop-updater:event";

let updaterWired = false;
let updater: UpdaterController | null = null;

function updaterPrefsFile(): string {
	return join(app.getPath("userData"), "desktop-updater.json");
}

function loadUpdaterPrefs(): UpdaterPrefs {
	try {
		const raw = JSON.parse(readFileSync(updaterPrefsFile(), "utf8")) as { skipVersion?: unknown };
		return { skipVersion: typeof raw.skipVersion === "string" ? raw.skipVersion : null };
	} catch {
		return { ...DEFAULT_UPDATER_PREFS };
	}
}

function saveUpdaterPrefs(prefs: UpdaterPrefs): void {
	const file = updaterPrefsFile();
	const tmp = `${file}.tmp`;
	writeFileSync(tmp, `${JSON.stringify({ schemaVersion: 1, ...prefs }, null, 2)}\n`, "utf8");
	renameSync(tmp, file);
}

function hasUpdateFeed(): boolean {
	try {
		return existsSync(join(process.resourcesPath, "app-update.yml"));
	} catch {
		return false;
	}
}

function updaterFeedOverride(): string | null {
	const feed = process.env.PI_DESKTOP_UPDATE_FEED?.trim();
	return feed ? feed : null;
}

function resolveDesktopUpdaterMode(): { mode: "auto" | "manual"; reason: UpdaterModeReason } {
	return resolveUpdaterMode({
		isPackaged: app.isPackaged,
		portable: portablePaths?.isPortable === true,
		hasUpdateFeed: hasUpdateFeed(),
		override: process.env.PI_DESKTOP_UPDATE_MODE ?? null,
	});
}

let lastUpdaterPhase = "";
let lastUpdaterTenth = -1;

function logUpdaterTransition(state: ReturnType<UpdaterController["getState"]>): void {
	if (updaterFeedOverride() === null) return;
	const tenth = state.phase === "downloading" ? Math.floor(state.percent / 10) : -1;
	if (state.phase === lastUpdaterPhase && tenth === lastUpdaterTenth) return;
	lastUpdaterPhase = state.phase;
	lastUpdaterTenth = tenth;
	console.log(
		`[updater] phase=${state.phase} version=${state.targetVersion ?? "-"} mode=${state.mode}/${state.modeReason}` +
			` percent=${state.percent} notes=${state.notes.length}${state.error ? ` error=${state.error}` : ""}`,
	);
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function updaterChannel(value: unknown): "shell" | "runtime" {
	return value === "runtime" ? "runtime" : "shell";
}

function runtimePlatform(): "win32" | "darwin" | "linux" {
	return process.platform === "win32" || process.platform === "darwin" ? process.platform : "linux";
}

function runtimeArch(): "x64" | "arm64" {
	return process.arch === "arm64" ? "arm64" : "x64";
}

async function attachRuntimeChannel(controller: UpdaterController): Promise<void> {

	if (!RUNTIME_SELF_UPDATE_ENABLED) {
		console.log(`[desktop] kernel: 内核权威链 = ${KERNEL_AUTHORITY}（运行时自更新已停用，内核升级走 npm i -g）`);
		return;
	}
	const feed = updaterFeedOverride() ?? DEFAULT_RUNTIME_FEED_URL;
	const protocol = await readBundledProtocolVersion(join(bundledAppRoot(), "dist"));
	if (protocol === null) console.warn("[desktop] 读不到自带运行时的协议版本，运行时更新闸门将一律拒绝");
	const engine = createRuntimeUpdater({
		runtimeRootDir: desktopRuntimeRootDir(),
		feedUrl: feed,
		publicKeyPem: RUNTIME_PUBLIC_KEY_PEM,
		shell: {
			protocol: protocol ?? 0,
			capability: SHELL_CAPABILITY_VERSION,
			platform: runtimePlatform(),
			arch: runtimeArch(),
		},
		installedVersion: () => activeRuntimeVersion,
		publish: (event) => controller.pushRuntimeEvent(event),
		log: (message) => console.warn(message),
	});
	controller.attachRuntime({ engine, applySwitch: applyRuntimeSwitch, currentVersion: () => activeRuntimeVersion });
	if (process.env.PI_DESKTOP_RUNTIME_AUTOCHECK !== "1") return;

	await serverLifecycle.catch(() => {});
	const found = await controller.check({ channel: "runtime" });
	if (!found || process.env.PI_DESKTOP_RUNTIME_AUTOAPPLY !== "1") return;
	if (await controller.download({ channel: "runtime" })) await controller.applyRuntime();
}

async function wireAutoUpdater(): Promise<void> {
	if (updaterWired) return;
	updaterWired = true;
	const mode = resolveDesktopUpdaterMode();
	const feedOverride = updaterFeedOverride();
	let cancelTokenFactory: (() => UpdaterCancelToken) | null = null;
	const controller = createUpdaterController({
		mode,
		currentVersion: app.getVersion(),
		loadPrefs: loadUpdaterPrefs,
		savePrefs: saveUpdaterPrefs,
		createCancelToken: () => (cancelTokenFactory ? cancelTokenFactory() : null),

		autoDownload: feedOverride !== null,
		publish: (state) => {
			broadcastDesktop(UPDATER_EVENT_CHANNEL, state);
			logUpdaterTransition(state);
		},
		log: (message) => console.warn(message),
	});
	updater = controller;

	ipcMain.handle("pi-desktop-updater:state", (event) => {
		assertTrustedDesktopRequest(event);
		return controller.getState();
	});
	ipcMain.handle("pi-desktop-updater:check", async (event, options: unknown) => {
		assertTrustedDesktopRequest(event);
		const record = typeof options === "object" && options !== null ? (options as Record<string, unknown>) : {};
		return await controller.check({ manual: record.manual === true, channel: updaterChannel(record.channel) });
	});
	ipcMain.handle("pi-desktop-updater:download", async (event, options: unknown) => {
		assertTrustedDesktopRequest(event);
		return await controller.download({ channel: updaterChannel(asRecord(options)?.channel) });
	});
	ipcMain.handle("pi-desktop-updater:cancel", (event, options: unknown) => {
		assertTrustedDesktopRequest(event);
		return controller.cancelDownload({ channel: updaterChannel(asRecord(options)?.channel) });
	});
	ipcMain.handle("pi-desktop-updater:apply-runtime", async (event) => {
		assertTrustedDesktopRequest(event);
		return await controller.applyRuntime();
	});
	ipcMain.handle("pi-desktop-updater:skip", (event, version: unknown) => {
		assertTrustedDesktopRequest(event);
		controller.skip(typeof version === "string" ? version : null);
		return true;
	});
	ipcMain.handle("pi-desktop-updater:quit-install", (event) => {
		assertTrustedDesktopRequest(event);
		return controller.quitAndInstall();
	});

	ipcMain.handle("pi-desktop:update-install-local-msi", async (event) => {
		assertTrustedDesktopRequest(event);
		if (process.platform !== "win32") return { ok: false as const, error: "unsupported-platform" };
		try {
			const picked = await dialog.showOpenDialog({
				properties: ["openFile"],
				filters: [{ name: "MSI", extensions: ["msi"] }],
			});
			if (picked.canceled || !picked.filePaths[0]) return { ok: false as const, cancelled: true as const };
			const { buildMsiQuitInstallScript, validateMsiPath } = await import("./msi-quit-install.js");
			const msi = validateMsiPath(picked.filePaths[0]);
			const script = buildMsiQuitInstallScript(msi, process.pid);
			const { tmpdir } = await import("node:os");
			const { randomUUID } = await import("node:crypto");
			const ps1 = join(tmpdir(), `pi-msi-install-${randomUUID()}.ps1`);
			const tmp = `${ps1}.tmp`;
			writeFileSync(tmp, script, "utf8");
			renameSync(tmp, ps1);
			const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps1], {
				detached: true,
				stdio: "ignore",
				windowsHide: true,
			});
			child.unref();
			app.quit();
			return { ok: true as const };
		} catch (error) {
			return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
		}
	});

	await attachRuntimeChannel(controller);
	if (mode.mode === "manual") {

		console.log(`[desktop] 不走应用内自动更新（${mode.reason}），界面给下载页入口`);
		return;
	}
	if (process.platform === "darwin") {
		const appBundle = resolveMacAppBundlePath(process.execPath);
		const hasAppleDevSig = appBundle ? await hasAppleDeveloperSignature(appBundle) : false;
		if (!hasAppleDevSig) {

			console.log("[desktop] macOS 未检测到 Developer ID 签名，启用 macOS 原地自更新通道");
			const githubRepo = readGithubRepoFromAppUpdate(process.resourcesPath);
			const defaultFeedUrl = readFeedUrlFromAppUpdate(process.resourcesPath);
			controller.attach(
				createMacSelfUpdaterAdapter({
					currentVersion: app.getVersion(),
					feedBaseUrl: feedOverride,
					defaultFeedUrl,
					githubRepo,
					quitApp: () => app.quit(),
					log: (message) => console.warn(message),
				}),
			);
			cancelTokenFactory = () => createMacCancelToken().token;
			controller.start();
			return;
		}
	}
	const updaterModule = (await import("electron-updater")) as typeof import("electron-updater") & {
		default?: { autoUpdater?: (typeof import("electron-updater"))["autoUpdater"] };
	};
	const autoUpdater = updaterModule.autoUpdater ?? updaterModule.default?.autoUpdater;
	if (!autoUpdater) {
		console.error("[desktop] electron-updater 未导出 autoUpdater，跳过自动更新接线");
		return;
	}
	if (feedOverride) {

		autoUpdater.setFeedURL({ provider: "generic", url: feedOverride });
		console.warn(`[desktop] 使用本地更新 feed：${feedOverride}（测试模式，会自动下载）`);
	}
	controller.attach(autoUpdaterAdapter(autoUpdater as unknown as AutoUpdaterLike));
	if (typeof updaterModule.CancellationToken === "function") {

		cancelTokenFactory = () => new updaterModule.CancellationToken();
	}
	controller.start();
}

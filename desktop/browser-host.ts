import {
	app,
	BrowserWindow,
	clipboard,
	dialog,
	ipcMain,
	Menu,
	nativeImage,
	screen,
	shell,
	WebContentsView,
	type IpcMainInvokeEvent,
	type Input,
	type Session,
	type WebContents,
} from "electron";
import { mkdir, readFile, realpath, rm, stat, writeFile, rename } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { formatAgentClientIdArg } from "./agent-client-id.js";
import { BrowserManager } from "../browser/runtime/manager.js";
import { ElectronChromeExtensions } from "electron-chrome-extensions";
import { extractCrxInto, readCrxManifest } from "../browser/runtime/crx.js";
import {
	applyExtensionCompat,
	compatVersionOf,
	COMPAT_VERSION,
	isInside,
} from "../browser/runtime/extension-compat.js";
import {
	extensionOptionsPath,
	extensionPageUrl,
	extensionPopupPath,
	mergeExtensionList,
	parseInstalledExtensions,
	removeInstalledExtension,
	upsertInstalledExtension,
	type ExtensionEntry,
	type InstalledExtension,
} from "../browser/runtime/extension-state.js";
import { fillCredential, fillTotpCode, publicCredential } from "../browser/runtime/credentials.js";
import { mergeCredentials, parseCredentialCsv } from "../browser/runtime/credentials-csv.js";
import { BOOKMARK_FILE_MAX_BYTES, mergeBookmarks, parseBookmarks } from "../browser/runtime/bookmarks-import.js";
import { publicPasskey } from "../browser/runtime/passkeys.js";
import { PASSKEY_PROMPT_MS, passkeyPromptDataUrl } from "../browser/runtime/passkey-prompt.js";
import {
	clampPopupSize,
	placePopup,
	POPUP_DEFAULT_SIZE,
	POPUP_MEASURE_SCRIPT,
	type PopupArea,
	type PopupPoint,
	type PopupSize,
} from "../browser/runtime/extension-popup.js";
import { isWebUrl, webOrigin } from "../browser/runtime/urls.js";
import {
	createTotpEntry,
	normalizeOrigin,
	parseOtpauth,
	publicTotp,
	reorderTotpEntries,
	totpCode,
	toOtpauthUri,
	type PublicTotpEntry,
	type TotpEntry,
} from "../browser/runtime/totp.js";
import { decodeQrNativeImage } from "../browser/runtime/qr.js";
import { createBrowserExecutor } from "../browser/automation/executor.js";
import { parseDesignKind } from "../browser/runtime/customize.js";
import type { BrowserDesignHost, BrowserDesignPreview } from "../browser/automation/design.js";
import { collectExtensionRules, DeclarativeNetworkRules } from "../browser/runtime/dnr.js";
import { installExtensionBridge } from "../browser/runtime/extension-bridge.js";
import {
	BROWSER_PANEL_EVENTS,
	BROWSER_PANELS,
	type BrowserDesignKind,
	type BrowserDesignStatus,
	type BrowserKernelState,
	type BrowserMode,
	type BrowserPageRequest,
	type BrowserState,
	type KernelEnvironmentView,
} from "../browser/contracts.js";
import {
	agentPageWindowTitle,
	browserLayout,
	initialBrowserMode,
	isBrowserAssetUrl,
	isCustomCredentialAction,
	isTrustedAgentUrl,
	normalizeAgentUrl,
	panelLayerBounds,
	panelLayerDefaultSize,
	ACTION_POPUP_BLUR_GRACE_MS,
	PANEL_LAYER_SHOW_DELAY,
	MIN_SPLIT_RATIO,
	MAX_SPLIT_RATIO,
} from "./browser-policy.js";
import { parseTranslateBridgeRequest, translateTexts } from "../browser/runtime/translate-engines.js";

import { clampZoomLevel, matchWindowShortcut, type WindowShortcut } from "./window-shortcuts.js";

const TEXT_EXTENSIONS = new Set([
	".txt",
	".md",
	".markdown",
	".csv",
	".tsv",
	".json",
	".html",
	".htm",
	".xml",
	".yaml",
	".yml",
	".log",
	".js",
	".ts",
	".css",
	".svg",
]);
const MAX_FILE_BYTES = 32 * 1024 * 1024;

const MAX_CREDENTIAL_CSV_BYTES = 8 * 1024 * 1024;
const object = (value: unknown): Record<string, unknown> =>
	value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown): string => (typeof value === "string" ? value : "");

const QUOTE_MAX_CHARS = 6000;

const PAGE_TRANSLATE_SCRIPT = `(() => {
	const api = window.__PI_TRANSLATE__;
	if (!api || typeof api.togglePage !== "function") return "当前页面不支持全文翻译";
	const state = typeof api.getState === "function" ? api.getState().pageState : "";
	if (state === "translating") return "翻译进行中…";
	void api.togglePage();
	return state === "translated" ? "已恢复原文" : "正在翻译此页…";
})()`;

const PAGE_TRANSLATE_STATE_SCRIPT = `(() => {
	const api = window.__PI_TRANSLATE__;
	if (!api || typeof api.getState !== "function") return "null";
	return JSON.stringify(api.getState());
})()`;

const PAGE_MARKDOWN_SCRIPT = `(() => {
	const body = document.body ? document.body.innerText : "";
	return "# " + (document.title || location.href) + "\\n\\n来源：" + location.href + "\\n\\n" + body.slice(0, 30000);
})()`;

const extensionInstances = new WeakMap<Session, ElectronChromeExtensions>();
const extensionHosts = new WeakMap<Session, DesktopBrowserHost>();

function extensionHost(session: Session): DesktopBrowserHost {
	const host = extensionHosts.get(session);
	if (!host) throw new Error("Browser window is closed");
	return host;
}

function applyPopupSize(win: BrowserWindow, size: Partial<PopupSize>, anchor: PopupPoint, area: PopupArea): void {
	if (win.isDestroyed()) return;
	const fitted = clampPopupSize(size);
	const placed = placePopup(fitted, anchor, area);
	win.setBounds({ ...placed, width: fitted.width, height: fitted.height });
}

async function measurePopupContent(win: BrowserWindow): Promise<PopupSize> {
	let size: PopupSize = { ...POPUP_DEFAULT_SIZE };
	for (let pass = 0; pass < 2; pass++) {
		const measured = (await win.webContents.executeJavaScript(POPUP_MEASURE_SCRIPT).catch(() => undefined)) as
			Partial<PopupSize> | undefined;
		if (!measured) break;
		const next = clampPopupSize(measured);
		if (next.width === size.width && next.height === size.height) break;
		size = next;
		if (win.isDestroyed()) return size;
		win.setContentSize(size.width, size.height);

		await new Promise((done) => setTimeout(done, 16));
	}
	return size;
}

interface BrowserActionPopup {
	whenReady?: () => Promise<void>;
	isDestroyed?: () => boolean;
	show?: () => void;
	updatePosition?: () => void;
	browserWindow?: BrowserWindow;
}

async function fitBrowserActionPopup(popup: BrowserActionPopup): Promise<void> {
	await popup.whenReady?.();
	const win = popup.browserWindow;
	if (!win || win.isDestroyed() || popup.isDestroyed?.() || win.isVisible()) return;
	win.setContentSize(POPUP_DEFAULT_SIZE.width, POPUP_DEFAULT_SIZE.height);
	await new Promise((done) => setTimeout(done, 16));
	const size = await measurePopupContent(win);
	if (win.isDestroyed() || popup.isDestroyed?.()) return;
	win.setContentSize(size.width, size.height);

	popup.updatePosition?.();
	popup.show?.();
	if (!win.isDestroyed()) win.focus();
}

export interface KernelBridge {
	refresh: () => Promise<BrowserKernelState | undefined>;
	environment: () => Promise<KernelEnvironmentView>;
	upgrade: () => Promise<{ ok: boolean; message: string }>;
	installNode: () => Promise<{ ok: boolean; message: string }>;
	install: () => Promise<{ ok: boolean; message: string }>;
	restart: () => Promise<{ ok: boolean; message: string }>;
}

export class DesktopBrowserHost {
	readonly browser: BrowserManager;
	private agent: WebContentsView | null = null;

	private extensionWindows = new Map<string, BrowserWindow>();

	private readonly actionPopupShownAt = new WeakMap<BrowserWindow, number>();

	private readonly extensionWins = new Set<BrowserWindow>();

	private chromeExtensions?: ElectronChromeExtensions;

	private readonly networkRules: DeclarativeNetworkRules;
	private readonly extensionBridgeReady: Promise<void>;
	private networkRulesDirty = false;
	private networkRuleCount = 0;
	private mode: BrowserMode;
	private splitRatio: number;

	private passkeyPrompt: BrowserWindow | null = null;
	private agentUrl = "";
	private agentReady = false;

	private agentReferenceReady = false;
	private agentGeneration = 0;
	private agentError: string | undefined;

	private kernelState: BrowserKernelState | undefined;

	private kernelMissing: BrowserState["kernelMissing"] | undefined;

	private kernelRepair: BrowserState["kernelRepair"] | undefined;
	private kernelBridge: KernelBridge | null = null;

	private overlay = false;

	private panelView: WebContentsView | null = null;
	private panelName: string | undefined;
	private panelSize: { width: number; height: number } | undefined;
	private panelVisible = false;
	private disposed = false;
	private fileGrants = new Set<string>();
	private shortcutContents = new WeakSet<WebContents>();
	private lastAgentShortcut = "";
	private lastAgentShortcutAt = 0;

	private readonly themeKeys = new WeakMap<WebContents, string>();

	private readonly designHost: BrowserDesignHost = {
		designStatus: () => this.browser.designStatuses(),
		designDocument: (kind) => this.browser.designDocument(kind),
		saveDesign: (kind, content) => this.saveDesign(kind, content),
		resetDesign: (kind) => this.resetDesign(kind),
		previewDesign: (kind) => this.previewDesign(kind),
	};
	private readonly ipcChannels = [
		"pi-browser:trust",
		"pi-browser:shell",
		"pi-browser:page-call",
		"pi-desktop:browser-set-mode",
		"pi-desktop:browser-set-split-ratio",
		"pi-desktop:browser-get-startup-mode",
		"pi-desktop:browser-set-startup-mode",
		"pi-desktop:browser-get-state",
		"pi-desktop:browser-reference-ready",
		"pi-desktop:ui-scale-set",
		"pi-desktop:browser-create-tab",
		"pi-browser:capture-visible-tab",
		"pi-browser:translate",
		"pi-browser:translate-config",
		"pi-browser:downloads-reveal",
	];

	constructor(
		private readonly window: BrowserWindow,
		private readonly options: {
			assetsDir: string;
			browserPreload: string;
			agentPreload: string;

			agentClientId?: string;
			dataDir: string;

			onAgentReady?: () => void;

			probeAgentBuild?: () => Promise<{ ok: boolean; message?: string }>;
		},
	) {
		this.browser = new BrowserManager({
			window,
			preloadPath: options.browserPreload,
			assetsDir: options.assetsDir,
			dataDir: options.dataDir,
			onChange: () => this.publish(),
			onFileDrop: (file) => void this.installDroppedCrx(file),
			extensionHooks: {
				addTab: (contents, owner) => this.chromeExtensions?.addTab(contents, owner),
				selectTab: (contents) => this.chromeExtensions?.selectTab(contents),
			},
			onContextMenu: (contents, params) => this.showPageContextMenu(contents, params),
		});
		this.networkRules = new DeclarativeNetworkRules(this.browser.session);
		this.networkRules.start();

		this.extensionBridgeReady = installExtensionBridge(this.browser.session, options.dataDir).catch((err: Error) =>
			console.warn(`[desktop] [extensions] 扩展桥注册失败：${err.message}`),
		);
		const settings = this.browser.getSettings();
		this.mode = initialBrowserMode(settings);
		this.splitRatio = typeof settings.splitRatio === "number" ? settings.splitRatio : 0.5;
		this.installIpc();
		this.installPermissions();
		this.installChromeExtensions();
		window.on("resize", () => this.layout());
		window.on("enter-full-screen", () => this.layout());
		window.on("leave-full-screen", () => this.layout());
		window.webContents.on("did-finish-load", () => this.publish());

		window.webContents.on("dom-ready", () => this.applyChromeTheme());
		this.attachShortcuts(window.webContents);
		this.publish();
		void this.restoreExtensions();
	}

	isTrustedContents(contents: WebContents, kind: "window" | "controller" = "window"): boolean {
		if (contents.isDestroyed() || this.disposed) return false;
		if (kind === "window" && contents === this.window.webContents)
			return isBrowserAssetUrl(contents.getURL(), this.options.assetsDir);
		if (contents === this.agent?.webContents) return isTrustedAgentUrl(contents.getURL(), this.agentUrl);
		return (
			kind === "controller" &&
			this.browser
				.getTabs()
				.some(
					(tab) =>
						this.browser.getWebContents(tab.id) === contents &&
						!tab.internal &&
						isTrustedAgentUrl(contents.getURL(), this.agentUrl),
				)
		);
	}

	private internal(event: IpcMainInvokeEvent): boolean {
		return (
			event.senderFrame === event.sender.mainFrame &&
			(event.sender === this.window.webContents ||
				event.sender === this.panelView?.webContents ||
				this.browser.isInternalContents(event.sender)) &&

			isBrowserAssetUrl(event.sender.getURL(), this.options.assetsDir, [this.browser.customization.path("newtab")])
		);
	}

	private controller(event: IpcMainInvokeEvent): boolean {
		return event.senderFrame === event.sender.mainFrame && this.isTrustedContents(event.sender, "controller");
	}

	private installIpc(): void {
		for (const channel of this.ipcChannels) ipcMain.removeHandler(channel);
		ipcMain.handle("pi-browser:trust", (event) => ({
			internal: this.internal(event),
			controller: this.controller(event),
		}));
		ipcMain.handle("pi-browser:shell", (event, action: unknown, args: unknown) => {
			if (!this.internal(event)) throw new Error("Untrusted browser shell request");
			return this.call(text(action), object(args), event.sender);
		});

		ipcMain.handle("pi-desktop:browser-reference-ready", (event) => {
			if (event.senderFrame !== event.sender.mainFrame) return false;
			if (!this.agent || event.sender !== this.agent.webContents) return false;
			this.agentReferenceReady = true;
			return true;
		});

		ipcMain.handle("pi-desktop:ui-scale-set", (event, scale: unknown) => {
			if (event.senderFrame !== event.sender.mainFrame) return false;
			if (!this.agent || event.sender !== this.agent.webContents) return false;
			return this.applyUiScale(scale);
		});
		ipcMain.handle("pi-browser:page-call", async (event, request: unknown) => {
			if (!this.controller(event))
				return {
					ok: false,
					error: "This page is not a trusted Agent. Connect its address in the browser settings first.",
				};
			const req = object(request);
			if (typeof req.op !== "string") return { ok: false, error: "Invalid page request" };
			if (req.op === "openOptions") {
				this.window.webContents.send("pi-browser:open-options");
				return { ok: true, result: { opened: true } };
			}
			return createBrowserExecutor(this.browser, {
				allowEval: this.browser.getSettings().allowEval === true,
				aiControl: this.browser.getSettings().aiControl !== false,
				allowShot: this.browser.getSettings().allowShot !== false,
				allowScripts: this.browser.getSettings().allowScripts !== false,
				scripts: this.browser,
				design: this.designHost,
			})(req as BrowserPageRequest, event.sender.id);
		});
		ipcMain.handle("pi-desktop:browser-set-mode", (event, mode: unknown) => {
			if (!this.isTrustedContents(event.sender, "window")) throw new Error("Untrusted request");
			if (mode === "browser" || mode === "agent" || mode === "split") {
				this.setMode(mode);
				return true;
			}
			return false;
		});
		ipcMain.handle("pi-desktop:browser-set-split-ratio", (event, ratio: unknown) => {
			if (!this.isTrustedContents(event.sender, "window")) throw new Error("Untrusted request");
			const num = Number(ratio);
			if (Number.isFinite(num)) {
				this.splitRatio = Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, num));
				this.browser.saveSettings({ ...this.browser.getSettings(), splitRatio: this.splitRatio });
				this.publish();
				return true;
			}
			return false;
		});
		ipcMain.handle("pi-desktop:browser-get-state", (event) => {
			if (!this.isTrustedContents(event.sender, "window")) throw new Error("Untrusted request");
			return this.getState();
		});

		ipcMain.handle("pi-desktop:browser-get-startup-mode", (event) => {
			if (!this.isTrustedContents(event.sender, "window")) throw new Error("Untrusted request");
			return this.browser.getSettings().defaultMode;
		});
		ipcMain.handle("pi-desktop:browser-set-startup-mode", (event, mode: unknown) => {
			if (!this.isTrustedContents(event.sender, "window")) throw new Error("Untrusted request");
			if (mode !== "browser" && mode !== "agent" && mode !== "split") return false;
			this.browser.saveSettings({ ...this.browser.getSettings(), defaultMode: mode });
			return true;
		});
		ipcMain.handle("pi-desktop:browser-create-tab", (event, url: unknown) => {
			if (!this.isTrustedContents(event.sender, "window")) throw new Error("Untrusted request");
			const tabId = this.browser.createTab(typeof url === "string" ? url : undefined);
			if (this.mode === "agent") this.setMode("split");
			return tabId;
		});

		ipcMain.handle("pi-browser:autofill-lookup", (event) => {
			const origin = this.webFrameOrigin(event);
			return this.browser.storage
				.listPasswords()
				.filter((entry) => webOrigin(entry.url) === origin)
				.map((entry) => ({ id: entry.id, name: entry.name, username: entry.username }));
		});

		ipcMain.handle("pi-browser:translate", async (event, payload: unknown) => {
			this.webFrameOrigin(event);
			const settings = this.browser.getSettings();
			const request = parseTranslateBridgeRequest(payload, settings.translateTarget);
			return await translateTexts({
				texts: request.texts,
				target: request.target,
				engine: settings.translateEngine,
			});
		});

		ipcMain.handle("pi-browser:translate-config", (event) => {
			this.webFrameOrigin(event);
			const settings = this.browser.getSettings();
			return { target: settings.translateTarget, autoPrompt: settings.translateAutoPrompt !== false };
		});
		ipcMain.handle("pi-browser:passkey-confirm", async (event) => {
			const origin = this.webFrameOrigin(event);
			return await this.confirmPasskey(origin);
		});
		ipcMain.handle("pi-browser:autofill-pick", async (event, id: unknown) => {
			const origin = this.webFrameOrigin(event);
			const entry = this.browser.storage
				.listPasswords()
				.find((item) => item.id === id && webOrigin(item.url) === origin);
			if (!entry) throw new Error("This credential belongs to a different website");
			await fillCredential(event.sender, entry);
			return true;
		});

		ipcMain.handle("pi-browser:downloads-reveal", (event, id: unknown) => {
			this.webFrameOrigin(event);
			const item = this.browser.getDownloads().find((entry) => entry.id === id && entry.state === "completed");
			if (!item) return false;
			shell.showItemInFolder(item.path);
			return true;
		});

		ipcMain.handle("pi-browser:capture-visible-tab", async (event, options: unknown) => {
			if (event.sender.session !== this.browser.session) throw new Error("Untrusted capture request");
			const origin = event.senderFrame?.url || event.sender.getURL();
			if (!origin.startsWith("chrome-extension://")) throw new Error("Untrusted capture request");
			return this.captureVisibleTab(object(options));
		});
	}

	private webFrameOrigin(event: IpcMainInvokeEvent): string {
		if (event.sender.session !== this.browser.session) throw new Error("Untrusted website request");
		const url = event.senderFrame?.url || event.sender.getURL();
		const origin = webOrigin(url);
		if (!origin) throw new Error("This action is only available on websites");
		return origin;
	}

	private async confirmPasskey(_origin: string): Promise<boolean> {
		if (this.passkeyPrompt && !this.passkeyPrompt.isDestroyed()) {
			try {
				this.passkeyPrompt.close();
			} catch {}
		}
		let prompt: BrowserWindow;
		try {
			prompt = new BrowserWindow({
				parent: this.window,
				width: 372,
				height: 86,
				show: false,
				frame: false,
				resizable: false,
				minimizable: false,
				maximizable: false,
				fullscreenable: false,
				skipTaskbar: true,
				alwaysOnTop: true,
				focusable: false,
				roundedCorners: true,
				backgroundColor: "#1b1d24",
				webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false },
			});
		} catch {
			return true;
		}
		this.passkeyPrompt = prompt;
		return await new Promise<boolean>((resolve) => {
			let settled = false;
			const finish = (): void => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				if (!prompt.isDestroyed()) {
					try {
						prompt.destroy();
					} catch {}
				}
				if (this.passkeyPrompt === prompt) this.passkeyPrompt = null;
				resolve(true);
			};
			const timer = setTimeout(finish, PASSKEY_PROMPT_MS);
			prompt.once("closed", finish);
			void prompt
				.loadURL(passkeyPromptDataUrl(app.getLocale()))
				.then(() => {
					if (prompt.isDestroyed()) return;
					if (this.window && !this.window.isDestroyed()) {
						const bounds = this.window.getBounds();
						prompt.setBounds({
							x: Math.round(bounds.x + (bounds.width - 372) / 2),
							y: Math.round(bounds.y + (bounds.height - 86) / 2),
						});
					}
					prompt.showInactive();
				})
				.catch(finish);
		});
	}

	private installPermissions(): void {
		const session = this.browser.session;
		const permissionKey = (url: string, permission: string) => {
			try {
				return `${new URL(url).origin}|${permission}`;
			} catch {
				return "";
			}
		};
		const allowed = (url: string, permission: string) => {
			const saved = object(this.browser.getSettings().sitePermissions);
			return saved[permissionKey(url, permission)] === true;
		};
		session.setPermissionCheckHandler((_wc, permission, origin) => allowed(origin, permission));
		session.setPermissionRequestHandler((wc, permission, callback, details) => {
			const origin = details.requestingUrl || wc.getURL();
			if (allowed(origin, permission)) {
				callback(true);
				return;
			}
			if (!["media", "notifications", "geolocation", "fullscreen", "clipboard-sanitized-write"].includes(permission)) {
				callback(false);
				return;
			}
			void dialog
				.showMessageBox(this.window, {
					type: "question",
					title: "Website permission / 网站权限",
					message: `${origin}\n${permission}`,
					buttons: ["拒绝 / Deny", "允许此网站 / Allow this site"],
					defaultId: 0,
					cancelId: 0,
				})
				.then(({ response }) => {
					if (
						response === 1 &&
						!wc.isDestroyed() &&
						permissionKey(wc.getURL(), permission) === permissionKey(origin, permission)
					) {
						this.browser.saveSettings({
							...this.browser.getSettings(),
							sitePermissions: {
								...object(this.browser.getSettings().sitePermissions),
								[permissionKey(origin, permission)]: true,
							},
						});
						callback(true);
					} else callback(false);
				})
				.catch(() => callback(false));
		});
	}

	private scheduleNetworkRulesRefresh(): void {
		if (this.networkRulesDirty) return;
		this.networkRulesDirty = true;
		setTimeout(() => {
			this.networkRulesDirty = false;
			void this.refreshNetworkRules();
		}, 0);
	}

	private async refreshNetworkRules(): Promise<void> {
		const loaded = this.browser.session.extensions.getAllExtensions();
		const rules = await collectExtensionRules(loaded).catch((err: Error) => {
			console.warn(`[desktop] [extensions] 网络规则编译失败：${err.message}`);
			return [];
		});
		this.networkRules.setRules(rules);
		if (rules.length !== this.networkRuleCount) {
			this.networkRuleCount = rules.length;
			if (rules.length) console.log(`[desktop] [extensions] 已启用 ${rules.length} 条 declarativeNetRequest 静态规则`);
		}
	}

	private saveDesign(kind: BrowserDesignKind, content: unknown): BrowserDesignStatus {
		const status = this.browser.saveDesign(kind, content);
		this.applyChromeTheme();
		return status;
	}

	private resetDesign(kind: BrowserDesignKind): BrowserDesignStatus {
		const status = this.browser.resetDesign(kind);
		this.applyChromeTheme();
		return status;
	}

	private async previewDesign(kind: BrowserDesignKind): Promise<BrowserDesignPreview> {
		const newTab = this.browser.newTabUrl();
		const existing = this.browser.getTabs().find((tab) => tab.internal && tab.url === newTab);
		const id = existing?.id ?? this.browser.createTab("newtab");
		this.browser.activateTab(id);

		this.overlay = false;
		if (this.mode === "agent") this.setMode("browser");
		else this.layout();
		await this.browser.navigate("newtab", id);
		const contents = this.browser.getWebContents(id);
		if (!contents) throw new Error("Preview tab disappeared before it could be captured");

		const capture = async (): Promise<Electron.NativeImage | undefined> => {
			try {
				return await contents.capturePage();
			} catch {
				return undefined;
			}
		};
		let image = await capture();
		for (let attempt = 0; (!image || image.isEmpty()) && attempt < 3; attempt++) {
			await new Promise((done) => setTimeout(done, attempt === 0 ? 200 : 400));
			image = await capture();
		}
		if (!image || image.isEmpty())
			throw new Error(
				"预览需要一块可见的页面：新标签页已打开，但截图是空的（窗口最小化或被遮盖时会出现）。切到浏览器模式后再试。",
			);
		const maxEdge = 1280;
		const size = image.getSize();
		const scale = Math.min(1, maxEdge / Math.max(size.width, size.height) || 1);
		const width = Math.max(1, Math.round(size.width * scale));
		const height = Math.max(1, Math.round(size.height * scale));
		const shot = scale < 1 ? image.resize({ width, height }) : image;
		return {
			kind,
			url: newTab,
			image: {
				dataUrl: `data:image/jpeg;base64,${shot.toJPEG(72).toString("base64")}`,
				mimeType: "image/jpeg",
				width,
				height,
			},
		};
	}

	private applyChromeTheme(): void {
		if (this.disposed || this.window.isDestroyed()) return;
		void this.injectChromeTheme(this.window.webContents).catch(() => {});
		const panel = this.panelView?.webContents;
		if (panel && !panel.isDestroyed()) void this.injectChromeTheme(panel).catch(() => {});
	}

	private async injectChromeTheme(contents: WebContents): Promise<void> {
		const previous = this.themeKeys.get(contents);
		this.themeKeys.delete(contents);
		if (previous) {
			try {
				await contents.removeInsertedCSS(previous);
			} catch {}
		}
		const css = this.browser.themeCss();
		if (!css.trim() || contents.isDestroyed()) return;
		try {
			const key = await contents.insertCSS(css);
			if (key) this.themeKeys.set(contents, key);
		} catch {}
	}

	private async captureVisibleTab(options: Record<string, unknown>): Promise<string> {
		const id = this.browser.getActiveTabId();
		const contents = id ? this.browser.getWebContents(id) : undefined;
		if (!contents) throw new Error("No active tab to capture");
		const image = await contents.capturePage();
		if (image.isEmpty()) throw new Error("Active tab is not visible");
		if (options.format === "jpeg") {
			const quality = Number(options.quality);
			return `data:image/jpeg;base64,${image.toJPEG(Number.isFinite(quality) ? Math.round(quality) : 92).toString("base64")}`;
		}
		return `data:image/png;base64,${image.toPNG().toString("base64")}`;
	}

	private installChromeExtensions(): void {
		const session = this.browser.session;
		extensionHosts.set(session, this);
		let extensions = extensionInstances.get(session);
		if (!extensions) {
			try {
				extensions = new ElectronChromeExtensions({
					session,

					createTab: (details) => extensionHost(session).createTabForExtension(details),
					selectTab: (contents) => extensionHosts.get(session)?.selectTabForExtension(contents),
					removeTab: (contents) => extensionHosts.get(session)?.removeTabForExtension(contents),
					createWindow: (details) => extensionHost(session).createExtensionWindow(details),
					removeWindow: (window) => extensionHost(session).removeExtensionWindow(window),
					requestPermissions: (extension, permissions) =>
						extensionHost(session).askExtensionPermissions(extension, permissions),
				});

				extensions.on("browser-action-popup-created", (popup: unknown) => {
					void fitBrowserActionPopup(popup as BrowserActionPopup).catch((err: Error) =>
						console.warn(`[desktop] [extensions] 工具栏弹窗定尺寸失败：${err.message}`),
					);
				});
				extensionInstances.set(session, extensions);
			} catch (err) {

				console.warn(`[desktop] [extensions] 扩展语义层初始化失败：${(err as Error).message}`);
				return;
			}
		}
		this.chromeExtensions = extensions;

		for (const tab of this.browser.getTabs()) {
			const contents = this.browser.getWebContents(tab.id);
			if (contents) extensions.addTab(contents, this.window);
		}
		const active = this.browser.getActiveTabId();
		const activeContents = active ? this.browser.getWebContents(active) : undefined;
		if (activeContents) extensions.selectTab(activeContents);
	}

	private async createTabForExtension(details: chrome.tabs.CreateProperties): Promise<[WebContents, BrowserWindow]> {
		const url = typeof details.url === "string" ? details.url : undefined;
		const id = this.browser.createTab(url);
		const contents = this.browser.getWebContents(id);
		if (!contents) throw new Error("Failed to create tab");

		if (this.mode === "agent") this.setMode("split");
		return [contents, this.window];
	}

	private selectTabForExtension(contents: WebContents): void {
		const id = this.tabIdOf(contents);
		if (id) this.browser.activateTab(id);
	}

	private removeTabForExtension(contents: WebContents): void {
		const id = this.tabIdOf(contents);
		if (id) this.browser.closeTab(id);
	}

	private removeExtensionWindow(window: Electron.BaseWindow): void {

		if (window === this.window) throw new Error("Refusing to close the application window");
		if (!window.isDestroyed()) window.destroy();
	}

	private tabIdOf(contents: WebContents): string | undefined {
		return this.browser.getTabs().find((tab) => this.browser.getWebContents(tab.id) === contents)?.id;
	}

	private async createExtensionWindow(details: chrome.windows.CreateData): Promise<BrowserWindow> {
		const popup = details.type === "popup";
		const width = Math.max(320, Math.round(Number(details.width) || (popup ? 480 : 1024)));
		const height = Math.max(240, Math.round(Number(details.height) || (popup ? 600 : 720)));
		const left = Number(details.left);
		const top = Number(details.top);
		const win = new BrowserWindow({
			width,
			height,
			...(Number.isFinite(left) ? { x: Math.round(left) } : {}),
			...(Number.isFinite(top) ? { y: Math.round(top) } : {}),
			frame: !popup,
			autoHideMenuBar: true,
			show: false,
			webPreferences: {
				session: this.browser.session,
				sandbox: true,
				contextIsolation: true,
				nodeIntegration: false,
				webviewTag: false,
			},
		});
		this.extensionWins.add(win);
		win.on("closed", () => this.extensionWins.delete(win));
		win.webContents.setWindowOpenHandler(({ url }) => {
			if (isWebUrl(url)) void shell.openExternal(url);
			return { action: "deny" };
		});
		win.once("ready-to-show", () => {
			if (win.isDestroyed()) return;
			win.show();
			if (details.focused !== false) win.focus();
		});
		const url = Array.isArray(details.url) ? details.url[0] : details.url;
		try {
			await win.loadURL(typeof url === "string" && url ? url : "about:blank");
		} catch (err) {
			if (!win.isDestroyed()) win.destroy();
			throw err;
		}
		this.chromeExtensions?.addTab(win.webContents, win);
		return win;
	}

	private async askExtensionPermissions(
		extension: Electron.Extension,
		permissions: chrome.permissions.Permissions,
	): Promise<boolean> {
		const requested = [...(permissions.permissions ?? []), ...(permissions.origins ?? [])];
		const { response } = await dialog.showMessageBox(this.window, {
			type: "question",
			title: "Extension permission / 扩展权限",
			message: `${extension.name} ${extension.version}`,
			detail: requested.slice(0, 12).join("\n") || "(none)",
			buttons: ["拒绝 / Deny", "允许 / Allow"],
			defaultId: 0,
			cancelId: 0,
		});
		return response === 1;
	}

	private showPageContextMenu(contents: WebContents, params: Electron.ContextMenuParams): boolean {
		const template: Electron.MenuItemConstructorOptions[] = [];
		if (params.isEditable) {
			template.push({ role: "cut" }, { role: "copy" }, { role: "paste" }, { type: "separator" }, { role: "selectAll" });
		} else if (params.selectionText.trim()) {
			template.push({ role: "copy" });

			template.push({
				label: "引用到输入框 / Quote to input",
				click: () => this.quoteSelectionToAgent(contents, params.selectionText),
			});

			template.push({
				label: "翻译选中内容 / Translate selection",
				click: () => {
					void contents
						.executeJavaScript("window.__PI_TRANSLATE__ && window.__PI_TRANSLATE__.showSelection()")
						.catch(() => {});
				},
			});
			template.push({ type: "separator" });
		}
		let extensionItems: Electron.MenuItem[] = [];
		try {
			extensionItems = this.chromeExtensions?.getContextMenuItems(contents, params) ?? [];
		} catch {}
		if (extensionItems.length) {

			template.push(...(extensionItems as unknown as Electron.MenuItemConstructorOptions[]), { type: "separator" });
		}
		const history = contents.navigationHistory;
		template.push(
			{
				label: "后退 / Back",
				enabled: history.canGoBack(),
				click: () => history.canGoBack() && history.goBack(),
			},
			{
				label: "前进 / Forward",
				enabled: history.canGoForward(),
				click: () => history.canGoForward() && history.goForward(),
			},
			{ label: "重新加载 / Reload", click: () => contents.reload() },
		);
		if (!this.window.isDestroyed()) Menu.buildFromTemplate(template).popup({ window: this.window });
		return true;
	}

	getState(): BrowserState {
		return {
			mode: this.mode,
			splitRatio: this.splitRatio,
			activeTabId: this.browser?.getActiveTabId() ?? null,
			tabs: this.browser?.getTabs() ?? [],
			agentUrl: this.agentUrl,
			agentReady: this.agentReady,
			...(this.agentError ? { agentError: this.agentError } : {}),
			...(this.kernelState ? { kernel: this.kernelState } : {}),
			...(this.kernelMissing ? { kernelMissing: this.kernelMissing } : {}),
			...(this.kernelRepair ? { kernelRepair: this.kernelRepair } : {}),
		};
	}

	setKernelMissing(missing: BrowserState["kernelMissing"] | null): void {
		const next = missing ?? undefined;
		if (JSON.stringify(this.kernelMissing) === JSON.stringify(next)) return;
		this.kernelMissing = next;
		this.publish();
	}

	setKernelRepair(repair: BrowserState["kernelRepair"] | null): void {
		const next = repair ?? undefined;
		if (JSON.stringify(this.kernelRepair) === JSON.stringify(next)) return;
		this.kernelRepair = next;
		this.publish();
	}

	setKernelState(state: BrowserKernelState | undefined): void {
		if (JSON.stringify(this.kernelState) === JSON.stringify(state)) return;
		this.kernelState = state;
		this.publish();
	}

	setKernelBridge(bridge: KernelBridge | null): void {
		this.kernelBridge = bridge;
	}

	private publish(): void {
		if (this.disposed || !this.browser || this.window.isDestroyed()) return;
		const state = this.getState();
		for (const tab of this.browser.getTabs()) {
			const contents = this.browser.getWebContents(tab.id);
			if (contents) this.attachShortcuts(contents);
		}
		this.broadcast("pi-browser:state", state);
		this.layout();
	}

	private broadcast(channel: string, payload: unknown): void {
		const targets = [
			this.window.webContents,
			...this.browser
				.getTabs()
				.filter((tab) => tab.internal)
				.map((tab) => this.browser.getWebContents(tab.id)),
			this.agent?.webContents,
		];
		for (const contents of targets) {
			if (contents && !contents.isDestroyed()) contents.send(channel, payload);
		}
	}

	private layout(): void {
		if (this.disposed || this.window.isDestroyed() || !this.browser) return;
		const { width, height } = this.window.getContentBounds();
		const layout = browserLayout(width, height, this.mode, this.splitRatio);
		this.browser.layout(layout.browser);
		this.browser.setVisible(!this.overlay && layout.showBrowser);
		if (this.agent && !this.agent.webContents.isDestroyed()) {
			this.agent.setBounds(layout.agent);

			this.agent.setVisible(!this.overlay && layout.showAgent && this.agentError === undefined);
		}
		this.raisePanelLayer();
	}

	private async openPanelLayer(panel: string, tab?: string): Promise<boolean> {
		if (!(BROWSER_PANELS as readonly string[]).includes(panel)) throw new Error("Invalid panel");

		if (this.panelView && this.panelName === panel) {
			this.closePanelLayer();
			return false;
		}
		this.closePanelLayer();
		const view = new WebContentsView({
			webPreferences: {
				preload: this.options.browserPreload,
				sandbox: true,
				nodeIntegration: false,
				contextIsolation: true,
			},
		});
		view.setBackgroundColor("#00000000");
		this.panelView = view;
		this.panelName = panel;
		this.panelSize = panelLayerDefaultSize(panel);
		this.panelVisible = false;

		this.placePanelLayer();
		const url = pathToFileURL(join(this.options.assetsDir, "panel.html"));
		url.searchParams.set("panel", panel);

		if (tab) url.searchParams.set("tab", tab);
		view.webContents.on("dom-ready", () => {
			if (this.panelView === view) void this.injectChromeTheme(view.webContents).catch(() => {});
		});
		view.webContents.loadURL(url.href).catch((error: Error) => {
			if (this.panelView !== view) return;
			console.warn(`[desktop] [panel] 面板加载失败：${error.message}`);
			this.closePanelLayer();
		});

		setTimeout(() => {
			if (this.panelView === view) this.showPanelLayer();
		}, PANEL_LAYER_SHOW_DELAY).unref?.();
		return true;
	}

	private showPanelLayer(): void {
		const view = this.panelView;
		if (!view || this.panelVisible || this.window.isDestroyed()) return;
		this.panelVisible = true;
		this.placePanelLayer();
		this.window.contentView.addChildView(view);
		if (!view.webContents.isDestroyed()) view.webContents.focus();
	}

	private placePanelLayer(): void {
		const view = this.panelView;
		if (!view || this.window.isDestroyed()) return;
		const { width, height } = this.window.getContentBounds();
		const size = this.panelSize ?? panelLayerDefaultSize(this.panelName ?? "");
		view.setBounds(panelLayerBounds({ width, height }, size));
	}

	private raisePanelLayer(): void {
		const view = this.panelView;
		if (!view || !this.panelVisible || this.window.isDestroyed()) return;
		this.placePanelLayer();
		const children = this.window.contentView.children;
		if (children[children.length - 1] === view) return;
		console.log("[panel-diag] raise (was not topmost)");
		this.window.contentView.removeChildView(view);
		this.window.contentView.addChildView(view);
	}

	private closePanelLayer(): void {
		const view = this.panelView;
		this.panelView = null;
		this.panelName = undefined;
		this.panelSize = undefined;
		this.panelVisible = false;
		if (!view) return;
		if (!this.window.isDestroyed()) this.window.contentView.removeChildView(view);
		if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false });

		if (!this.window.isDestroyed() && !this.focusedActionPopup()) this.window.webContents.focus();
	}

	private focusedActionPopup(): boolean {
		for (const [key, win] of this.extensionWindows) {
			if (!key.startsWith("popup:") || win.isDestroyed()) continue;
			if (win.isFocused()) return true;
		}
		return false;
	}

	private runWindowShortcut(action: WindowShortcut, contents: WebContents): void {
		switch (action.action) {
			case "reload":
				if (contents === this.agent?.webContents) contents.reload();
				else this.browser.reload();
				return;
			case "zoom":
				contents.setZoomLevel(clampZoomLevel(action.delta === 0 ? 0 : contents.getZoomLevel() + action.delta));
				return;
			case "ui-scale":
				this.agent?.webContents.send("pi-desktop:ui-scale-step", action.step);
				return;
			case "swallow":
				return;
			case "focus-address":
				this.window.webContents.focus();
				this.window.webContents.send("pi-browser:focus-address");
				return;
			case "new-tab":
				this.browser.createTab();
				this.setMode("browser");
				return;
			case "close-tab": {
				const id = this.browser.getActiveTabId();
				if (id) this.browser.closeTab(id);
				return;
			}
			case "mode":
				this.setMode(action.mode);
				return;
		}
	}

	private applyUiScale(scale: unknown): boolean {
		const value = typeof scale === "number" ? scale : Number.NaN;
		if (!Number.isFinite(value) || value < 0.5 || value > 3) return false;
		const view = this.agent?.webContents;
		if (!view || view.isDestroyed()) return false;
		view.setZoomFactor(value);
		return true;
	}

	forwardAgentShortcut(input: Input): boolean {
		if (
			input.type !== "keyDown" ||
			!(input.control || input.meta) ||
			input.alt ||
			input.shift ||
			input.isAutoRepeat ||
			this.mode === "browser" ||
			this.overlay ||
			!this.agent ||
			this.agent.webContents.isDestroyed()
		)
			return false;
		const key = input.key.toLowerCase();
		if (key !== "j" && key !== "w" && key !== "pageup" && key !== "pagedown") return false;
		const signature = [input.key, input.code, input.control, input.meta, input.shift, input.alt].join(":");
		const now = Date.now();
		if (signature === this.lastAgentShortcut && now - this.lastAgentShortcutAt < 50) return true;
		this.lastAgentShortcut = signature;
		this.lastAgentShortcutAt = now;
		const init = JSON.stringify({
			key: input.key,
			code: input.code,
			ctrlKey: input.control,
			metaKey: input.meta,
			shiftKey: input.shift,
			altKey: input.alt,
			bubbles: true,
			cancelable: true,
		});
		void this.agent.webContents
			.executeJavaScript(
				`(() => { const target = document.activeElement || document.body; target?.dispatchEvent(new KeyboardEvent("keydown", ${init})); })()`,
			)
			.catch(() => {});
		return true;
	}

	private attachShortcuts(contents: WebContents): void {
		if (this.shortcutContents.has(contents)) return;
		this.shortcutContents.add(contents);
		contents.on("before-input-event", (event, input) => {

			const action = matchWindowShortcut(input, {
				agentView: contents === this.agent?.webContents,
				shellView: contents === this.window.webContents,
				mode: this.mode,
			});
			if (action) {
				event.preventDefault();
				this.runWindowShortcut(action, contents);
				return;
			}

			if (contents === this.agent?.webContents && this.forwardAgentShortcut(input)) event.preventDefault();
		});
	}

	setMode(mode: BrowserMode): void {
		if (!["browser", "agent", "split"].includes(mode)) throw new Error("Invalid browser mode");
		this.mode = mode;
		this.publish();
		if (mode === "agent") this.agent?.webContents.focus();
		else this.browser.getWebContents(this.browser.getActiveTabId() ?? "")?.focus();
	}

	async connectAgent(value: string, persist = true): Promise<void> {
		const url = normalizeAgentUrl(value);
		const generation = ++this.agentGeneration;
		this.agentUrl = url;
		this.agentReady = false;
		this.agentReferenceReady = false;
		this.agentError = undefined;
		this.kernelRepair = undefined;
		if (persist) this.browser.saveSettings({ ...this.browser.getSettings(), agentUrl: url });
		if (!this.agent) {
			this.agent = new WebContentsView({
				webPreferences: {
					preload: this.options.agentPreload,
					sandbox: true,
					contextIsolation: true,
					nodeIntegration: false,
					...(this.options.agentClientId
						? { additionalArguments: [formatAgentClientIdArg(this.options.agentClientId)] }
						: {}),
				},
			});
			this.window.contentView.addChildView(this.agent);
			this.attachShortcuts(this.agent.webContents);
			this.agent.webContents.setWindowOpenHandler(({ url: external }) => {
				try {
					this.browser.createTab(external);
					this.setMode(this.mode === "agent" ? "split" : this.mode);
				} catch {}
				return { action: "deny" };
			});
			this.agent.webContents.on("will-redirect", (event, target) => {
				if (!isTrustedAgentUrl(target, this.agentUrl)) event.preventDefault();
			});
			this.agent.webContents.on("will-navigate", (event, target) => {
				if (!isTrustedAgentUrl(target, this.agentUrl)) {
					event.preventDefault();
					try {
						this.browser.createTab(target);
						this.setMode(this.mode === "agent" ? "split" : this.mode);
					} catch {}
				}
			});

			this.agent.webContents.on("did-start-navigation", (details) => {
				if (!details.isMainFrame || details.isSameDocument) return;
				this.agentReferenceReady = false;
			});
			this.agent.webContents.on("did-finish-load", () => {
				if (!this.agent || !isTrustedAgentUrl(this.agent.webContents.getURL(), this.agentUrl)) return;
				this.agentReady = true;
				this.agentError = undefined;
				this.publish();

				if (this.mode === "agent") this.agent.webContents.focus();
				try {
					this.options.onAgentReady?.();
				} catch (error) {
					console.warn("[desktop] onAgentReady failed:", error);
				}
				void this.probeAgentBuild();
			});
			this.agent.webContents.on("render-process-gone", (_event, details) =>
				this.setAgentError(`Agent renderer: ${details.reason}`),
			);

			this.agent.webContents.on("page-title-updated", (_event, title) => {
				const next = agentPageWindowTitle(title);
				if (!next || !this.agent || !isTrustedAgentUrl(this.agent.webContents.getURL(), this.agentUrl)) return;
				this.window.setTitle(next);
			});
		}
		this.publish();
		try {
			await this.agent.webContents.loadURL(url);
		} catch (error) {
			if (generation !== this.agentGeneration) return;
			this.setAgentError(error instanceof Error ? error.message : String(error));
			throw error;
		}
	}

	setAgentError(error: string): void {
		this.agentReady = false;
		this.agentReferenceReady = false;
		this.agentError = error;

		this.kernelRepair = undefined;
		this.publish();
	}

	private async probeAgentBuild(): Promise<void> {
		const probe = this.options.probeAgentBuild;
		if (!probe) return;
		const generation = this.agentGeneration;
		let verdict: { ok: boolean; message?: string } | null = null;
		try {
			verdict = await probe();
		} catch {
			return;
		}
		if (!verdict || this.disposed || generation !== this.agentGeneration) return;
		if (verdict.ok) {
			this.setKernelRepair(null);
			return;
		}
		this.setKernelRepair({ message: verdict.message ?? "这个内核的界面资源不完整，页面打不开" });
	}

	private async call(action: string, args: Record<string, unknown>, sender: WebContents): Promise<unknown> {

		if (isCustomCredentialAction(action)) {
			try {
				const url = sender.getURL();
				if (this.browser.customization.isNewTabFile(url)) {
					throw new Error("Custom newtab pages cannot access credentials");
				}
			} catch (e) {
				if (e instanceof Error && e.message === "Custom newtab pages cannot access credentials") throw e;
				throw new Error("Custom newtab pages cannot access credentials");
			}
		}
		switch (action) {
			case "state":
				return this.getState();
			case "focus": {

				if (this.mode === "agent" || this.overlay) return false;
				const active = this.browser.getWebContents(this.browser.getActiveTabId() ?? "");
				if (!active || active.isDestroyed() || active !== sender) return false;
				active.focus();
				return true;
			}
			case "overlay":

				if (sender === this.window.webContents) {
					this.overlay = args.open === true;
					this.layout();
				}
				return true;
			case "panel": {

				const size = object(args.size);
				if (sender === this.panelView?.webContents && Number(size.width) > 0 && Number(size.height) > 0) {
					this.panelSize = { width: Number(size.width), height: Number(size.height) };
					this.showPanelLayer();
					this.placePanelLayer();
					return true;
				}
				const event = text(args.event);
				if (event && (BROWSER_PANEL_EVENTS as readonly string[]).includes(event)) {

					this.broadcast("pi-browser:panel-event", event);
					return true;
				}
				if (args.open !== true) {
					this.closePanelLayer();
					return true;
				}
				return this.openPanelLayer(text(args.panel), text(args.tab) || undefined);
			}
			case "tabs.create": {
				const id = this.browser.createTab(text(args.url) || undefined);
				if (this.mode === "agent") this.setMode("browser");
				return id;
			}
			case "tabs.activate":
				this.browser.activateTab(text(args.id));
				return true;
			case "tabs.close":
				this.browser.closeTab(text(args.id));
				return true;
			case "tabs.menu":
				return await this.showTabMenu(text(args.id), object(args));
			case "page.translate":
				return await this.runPageCommand(PAGE_TRANSLATE_SCRIPT);
			case "page.translateState":
				return await this.pageTranslateState();
			case "page.markdown":
				return await this.copyPageMarkdown();
			case "navigate":
				await this.browser.navigate(text(args.url));
				return true;
			case "back":
				this.browser.back();
				return true;
			case "forward":
				this.browser.forward();
				return true;
			case "reload":
				this.browser.reload();
				return true;
			case "devtools.toggle":
				return this.browser.toggleDevTools(text(args.id) || undefined);
			case "mode":
				this.setMode(text(args.mode) as BrowserMode);
				return true;
			case "splitRatio":
				this.splitRatio = Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, Number(args.ratio) || 0.5));
				this.browser.saveSettings({ ...this.browser.getSettings(), splitRatio: this.splitRatio });
				this.publish();
				return true;
			case "agent.connect":
				await this.connectAgent(text(args.url));

				await this.kernelBridge?.refresh();
				return true;
			case "kernel.status":
				if (!this.kernelBridge) return this.kernelState ?? null;
				return (await this.kernelBridge.refresh()) ?? this.kernelState ?? null;
			case "kernel.install":
				if (!this.kernelBridge) throw new Error("Kernel actions are unavailable");
				return await this.kernelBridge.install();
			case "kernel.restart":
				if (!this.kernelBridge) throw new Error("Kernel actions are unavailable");
				return await this.kernelBridge.restart();
			case "kernel.env":
				if (!this.kernelBridge) throw new Error("Kernel actions are unavailable");
				return await this.kernelBridge.environment();
			case "kernel.upgrade":
				if (!this.kernelBridge) throw new Error("Kernel actions are unavailable");
				return await this.kernelBridge.upgrade();
			case "kernel.installNode":
				if (!this.kernelBridge) throw new Error("Kernel actions are unavailable");
				return await this.kernelBridge.installNode();
			case "bookmarks.list":
				return this.browser.listBookmarks().children ?? [];
			case "bookmarks.save":
				this.browser.saveBookmarks({ type: "folder", name: "Bookmarks", children: args.bookmarks });
				this.publish();
				return true;
			case "bookmarks.import": {

				const chosen = await dialog.showOpenDialog(this.window, {
					properties: ["openFile"],
					filters: [
						{ name: "书签文件（HTML / JSON）", extensions: ["html", "htm", "json"] },
						{ name: "Chrome Bookmarks 数据文件", extensions: ["*"] },
					],
				});
				if (chosen.canceled || !chosen.filePaths[0]) return null;
				const source = chosen.filePaths[0];
				const info = await stat(source);
				if (info.size > BOOKMARK_FILE_MAX_BYTES)
					throw new Error(`That file is over ${BOOKMARK_FILE_MAX_BYTES / 1024 / 1024} MB`);
				const parsed = parseBookmarks(await readFile(source, "utf8"));
				const root = this.browser.listBookmarks();
				const merged = mergeBookmarks(root.children ?? [], parsed.nodes, {
					folderName: text(args.folderName),
				});
				if (merged.imported) {
					this.browser.saveBookmarks({ ...root, type: "folder", children: merged.children });
					this.publish();
				}
				return {
					imported: merged.imported,
					duplicate: merged.duplicate,
					skipped: parsed.skipped + merged.skipped,
				};
			}
			case "design.status":
				return this.browser.designStatuses();
			case "design.get":
				return this.browser.designDocument(parseDesignKind(args.kind));
			case "design.save":
				return this.saveDesign(parseDesignKind(args.kind), args.content);
			case "design.reset":
				return this.resetDesign(parseDesignKind(args.kind));
			case "history.list":
				return this.browser.listHistory();
			case "settings.get":
				return this.browser.getSettings();
			case "settings.save": {
				const settings = { ...this.browser.getSettings(), ...object(args.settings) };
				this.browser.saveSettings(settings);
				this.publish();
				return true;
			}
			case "passwords.list":

				return this.browser.storage.listPasswords().map(publicCredential);
			case "passwords.reveal": {
				const entry = this.browser.storage.listPasswords().find((item) => item.id === text(args.id));
				if (!entry) throw new Error("This credential no longer exists");
				return { password: entry.password };
			}
			case "passwords.upsert": {
				const entries = this.browser.storage.listPasswords();
				const id = text(args.id);
				const name = text(args.name).trim();
				const url = object(args) && typeof args.url === "string" ? args.url.trim() : "";
				const username = text(args.username).trim();
				const password = typeof args.password === "string" ? args.password : "";
				if (!name || !url) throw new Error("Name and URL are required");
				if (id) {
					const index = entries.findIndex((item) => item.id === id);
					if (index < 0) throw new Error("This credential no longer exists");

					entries[index] = { ...entries[index], name, url, username, ...(password ? { password } : {}) };
				} else {
					if (!password) throw new Error("Password is required");
					entries.push({
						id: randomUUID(),
						name,
						url,
						username,
						password,
						createdAt: new Date().toISOString(),
					});
				}
				this.browser.storage.savePasswords(entries);
				return this.browser.storage.listPasswords().map(publicCredential);
			}
			case "passwords.import": {

				const chosen = await dialog.showOpenDialog(this.window, {
					properties: ["openFile"],
					filters: [{ name: "CSV 密码文件", extensions: ["csv", "tsv", "txt"] }],
				});
				if (chosen.canceled || !chosen.filePaths[0]) return null;
				const source = chosen.filePaths[0];
				const info = await stat(source);
				if (info.size > MAX_CREDENTIAL_CSV_BYTES)
					throw new Error(`That file is over ${MAX_CREDENTIAL_CSV_BYTES / 1024 / 1024} MB`);
				const parsed = parseCredentialCsv(await readFile(source, "utf8"));
				const merged = mergeCredentials(this.browser.storage.listPasswords(), parsed.rows);
				if (merged.imported || merged.updated) this.browser.storage.savePasswords(merged.entries);
				return {
					imported: merged.imported,
					updated: merged.updated,
					duplicate: merged.duplicate,
					skipped: parsed.skipped,
				};
			}
			case "passwords.remove": {
				const id = text(args.id);
				const next = this.browser.storage.listPasswords().filter((item) => item.id !== id);
				this.browser.storage.savePasswords(next);
				return true;
			}
			case "passwords.save":
				return this.browser.storage.savePasswords(args.entries ?? args.passwords);
			case "passwords.available":
				return this.browser.storage.isEncryptionAvailable();
			case "passkeys.list":

				return this.browser.storage.listPasskeys().map(publicPasskey);
			case "passkeys.remove": {
				const id = text(args.id);
				if (!id) throw new Error("passkeys.remove requires an id");
				return this.browser.storage
					.savePasskeys(this.browser.storage.listPasskeys().filter((entry) => entry.id !== id))
					.map(publicPasskey);
			}
			case "passwords.fill": {
				const entry = this.browser.storage.listPasswords().find((entry) => entry.id === args.id);
				const contents = this.browser.getWebContents(this.browser.getActiveTabId() ?? "");
				if (!entry || !contents) throw new Error("Select a saved credential and open its website first");
				await fillCredential(contents, entry);
				this.setMode("browser");
				return true;
			}
			case "totp.available":
				return this.browser.storage.isEncryptionAvailable();
			case "totp.list":
				return this.totpEntries();
			case "totp.scan":
				return this.scanTotp();
			case "totp.importImage":
				return this.importTotpImage(text(args.dataUrl));
			case "totp.add":
				return this.addTotp(text(args.uri), args);
			case "totp.update":
				return this.updateTotp(text(args.id), args);
			case "totp.reorder":
				return this.browser.storage
					.saveTotp(reorderTotpEntries(this.browser.storage.listTotp(), args.ids))
					.map(publicTotp);
			case "totp.remove": {
				const id = text(args.id);
				if (!id) throw new Error("totp.remove requires an id");
				return this.browser.storage
					.saveTotp(this.browser.storage.listTotp().filter((entry) => entry.id !== id))
					.map(publicTotp);
			}
			case "totp.code":
				return totpCode(this.requireTotp(args.id));
			case "totp.export":
				return { uris: this.browser.storage.listTotp().map(toOtpauthUri) };
			case "totp.fill": {
				const entry = this.requireTotp(args.id);
				const contents = this.browser.getWebContents(this.browser.getActiveTabId() ?? "");
				if (!contents) throw new Error("Open the website you want to fill first");
				await fillTotpCode(contents, totpCode(entry).code);
				this.setMode("browser");
				return true;
			}
			case "scripts.list":
				return this.browser.listPageScripts();
			case "scripts.toggle": {
				const id = text(args.id);
				if (!id) throw new Error("scripts.toggle requires an id");
				const enabled = this.browser.setPageScriptEnabled(id, args.enabled === true);
				this.publish();
				return enabled;
			}
			case "scripts.remove": {
				const id = text(args.id);
				if (!id) throw new Error("scripts.remove requires an id");
				const removed = this.browser.removePageScript(id);
				this.publish();
				return removed;
			}
			case "downloads.list":
				return this.browser.getDownloads();
			case "download.open": {
				const item = this.browser.getDownloads().find((item) => item.id === args.id && item.state === "completed");
				if (!item) throw new Error("Download not available");
				return shell.openPath(item.path);
			}

			case "download.reveal": {
				const item = this.browser.getDownloads().find((item) => item.id === args.id && item.state === "completed");
				if (!item) throw new Error("Download not available");
				shell.showItemInFolder(item.path);
				return true;
			}
			case "extensions.list":
				return await this.listExtensions();
			case "extensions.toggle": {
				const path = text(args.path);
				if (!path) throw new Error("extensions.toggle requires a path");
				return await this.setExtensionEnabled(path, args.enabled !== false);
			}
			case "extensions.remove": {
				const path = text(args.path);
				if (!path) throw new Error("extensions.remove requires a path");
				await this.forgetExtension(path);
				return true;
			}
			case "extensions.reload": {
				const path = text(args.path);
				if (!path) throw new Error("extensions.reload requires a path");
				await this.reloadExtension(path);
				return true;
			}
			case "extensions.openPopup": {
				const path = text(args.path);
				if (!path) throw new Error("extensions.openPopup requires a path");
				return await this.openExtensionPage(path, object(args.anchor), "popup");
			}
			case "extensions.openOptions": {
				const path = text(args.path);
				if (!path) throw new Error("extensions.openOptions requires a path");
				return await this.openExtensionPage(path, object(args.anchor), "options");
			}
			case "extensions.menu":
				return await this.showExtensionMenu(Array.isArray(args.items) ? args.items : [], object(args.anchor));
			case "extensions.load": {
				const chosen = await dialog.showOpenDialog(this.window, { properties: ["openDirectory"] });
				if (chosen.canceled || !chosen.filePaths[0]) return null;
				return await this.loadExtensionDir(chosen.filePaths[0]);
			}
			case "extensions.installCrx": {
				const direct = text(args.path);
				if (direct) return await this.installCrx(direct);
				const chosen = await dialog.showOpenDialog(this.window, {
					properties: ["openFile"],
					filters: [{ name: "Chrome 扩展（.crx）", extensions: ["crx"] }],
				});
				if (chosen.canceled || !chosen.filePaths[0]) return null;
				return await this.installCrx(chosen.filePaths[0]);
			}
			case "data.import": {
				const chosen = await dialog.showOpenDialog(this.window, { properties: ["openDirectory"] });
				if (chosen.canceled || !chosen.filePaths[0]) return null;
				const result = this.browser.importLegacyData(chosen.filePaths[0]);
				this.publish();
				return result;
			}
			case "files.open":
				return this.openFile(args);
			case "files.read":
				return this.readGrantedFile(text(args.path));
			case "files.save":
				return this.saveGrantedFile(args);
			case "files.external": {
				const path = await this.grantedPath(text(args.path));
				return shell.openPath(path);
			}
			default:
				throw new Error(`Unknown browser action: ${action}`);
		}
	}

	private async grantedPath(path: string): Promise<string> {
		const actual = await realpath(path);
		if (!this.fileGrants.has(actual)) throw new Error("Choose the file with the browser's file picker first");
		return actual;
	}

	private extensionRoot(): string {
		return join(this.options.dataDir, "extensions");
	}

	private async readInstalled(): Promise<InstalledExtension[]> {
		try {
			const file = join(this.extensionRoot(), "installed.json");
			return parseInstalledExtensions(JSON.parse(await readFile(file, "utf8")));
		} catch {
			return [];
		}
	}

	private async writeInstalled(list: InstalledExtension[]): Promise<void> {
		const file = join(this.extensionRoot(), "installed.json");
		if (!list.length) {
			await rm(file, { force: true }).catch(() => {});
			return;
		}
		await mkdir(this.extensionRoot(), { recursive: true });
		await writeFile(file, JSON.stringify(list, null, 1), "utf8");
	}

	private async rememberExtension(dir: string, enabled: boolean): Promise<void> {
		await this.writeInstalled(upsertInstalledExtension(await this.readInstalled(), dir, enabled));
	}

	private async loadExtensionDir(dir: string): Promise<{ id: string; name: string; version: string }> {
		const target = resolve(dir);

		const existing = this.browser.session.extensions.getAllExtensions().find((item) => resolve(item.path) === target);
		const extension = existing ?? (await this.browser.session.extensions.loadExtension(target));
		await this.rememberExtension(target, true).catch((err: Error) =>
			console.warn(`[desktop] [extensions] 记录已装扩展失败：${err.message}`),
		);
		return { id: extension.id, name: extension.name, version: extension.version };
	}

	private async listExtensions(): Promise<ExtensionEntry[]> {
		const loaded = this.browser.session.extensions.getAllExtensions().map(({ id, name, version, path, manifest }) => ({
			id,
			name,
			version,
			path,
			popup: extensionPopupPath(manifest),
			options: extensionOptionsPath(manifest),
		}));
		const entries = mergeExtensionList(await this.readInstalled(), loaded);
		for (const entry of entries) {
			if (entry.name) continue;
			const manifest = await readCrxManifest(entry.path).catch(() => undefined);
			if (!manifest) continue;
			entry.name = manifest.name;
			entry.version = manifest.version;
		}
		return entries;
	}

	private async setExtensionEnabled(dir: string, enabled: boolean): Promise<boolean> {
		const target = resolve(dir);
		if (enabled) {
			await this.loadExtensionDir(target);
			this.scheduleNetworkRulesRefresh();
			return true;
		}
		const loaded = this.browser.session.extensions.getAllExtensions().find((item) => resolve(item.path) === target);
		if (loaded) this.browser.session.extensions.removeExtension(loaded.id);
		await this.rememberExtension(target, false);
		this.scheduleNetworkRulesRefresh();
		return false;
	}

	private async forgetExtension(dir: string): Promise<void> {
		const target = resolve(dir);
		const loaded = this.browser.session.extensions.getAllExtensions().find((item) => resolve(item.path) === target);
		if (loaded) this.browser.session.extensions.removeExtension(loaded.id);
		await this.writeInstalled(removeInstalledExtension(await this.readInstalled(), target));
		this.scheduleNetworkRulesRefresh();
	}

	private async reloadExtension(dir: string): Promise<void> {
		const target = resolve(dir);
		const loaded = this.browser.session.extensions.getAllExtensions().find((item) => resolve(item.path) === target);
		if (!loaded) throw new Error("Enable the extension before reloading it");
		this.browser.session.extensions.removeExtension(loaded.id);
		await this.loadExtensionDir(target);
		this.scheduleNetworkRulesRefresh();
	}

	private async openExtensionPage(
		dir: string,
		anchor: Record<string, unknown>,
		kind: "popup" | "options",
	): Promise<boolean> {
		const target = resolve(dir);
		const extension = this.browser.session.extensions.getAllExtensions().find((item) => resolve(item.path) === target);
		if (!extension) throw new Error("Enable the extension before opening its pages");
		const page = kind === "popup" ? extensionPopupPath(extension.manifest) : extensionOptionsPath(extension.manifest);
		if (!page) return false;
		const key = `${kind}:${extension.id}`;
		const existing = this.extensionWindows.get(key);
		if (existing && !existing.isDestroyed()) {
			this.actionPopupShownAt.set(existing, Date.now());
			existing.show();
			existing.focus();
			return true;
		}
		const action = kind === "popup";

		const size: PopupSize = action ? { ...POPUP_DEFAULT_SIZE } : { width: 900, height: 680 };
		const frame = this.window.getBounds();
		const anchorX = Number(anchor.x);
		const anchorY = Number(anchor.y);

		const point: PopupPoint = {
			x: Number.isFinite(anchorX) ? Math.round(anchorX) : frame.x + frame.width - 24,
			y: Number.isFinite(anchorY) ? Math.round(anchorY) : frame.y + 56,
		};
		const area: PopupArea = screen.getDisplayNearestPoint(point).workArea;
		const placed = placePopup(size, point, area);
		const win = new BrowserWindow({
			x: placed.x,
			y: placed.y,
			width: size.width,
			height: size.height,
			useContentSize: true,
			parent: this.window,
			frame: !action,
			title: extension.name,
			autoHideMenuBar: true,
			show: false,
			skipTaskbar: action,
			resizable: true,
			minimizable: !action,
			maximizable: !action,
			fullscreenable: false,
			hasShadow: true,

			roundedCorners: action ? false : undefined,
			webPreferences: {
				session: this.browser.session,
				sandbox: true,
				nodeIntegration: false,
				contextIsolation: true,
				webSecurity: true,
				webviewTag: false,
			},
		});
		this.extensionWindows.set(key, win);
		let closing = false;
		const close = (): void => {
			if (closing) return;
			closing = true;
			if (!win.isDestroyed()) win.close();
		};

		if (action)
			win.on("blur", () => {
				if (Date.now() - (this.actionPopupShownAt.get(win) ?? 0) < ACTION_POPUP_BLUR_GRACE_MS) return;
				close();
			});
		win.on("closed", () => {
			this.extensionWindows.delete(key);
			if (!this.disposed && !this.window.isDestroyed()) this.window.focus();
		});

		win.webContents.setWindowOpenHandler(({ url: destination }) => {
			if (isWebUrl(destination)) void shell.openExternal(destination);
			return { action: "deny" };
		});
		win.webContents.on("before-input-event", (event, input) => {
			if (input.type !== "keyDown") return;
			if (input.key === "Escape" && action) {
				event.preventDefault();
				close();
			}
		});
		win.once("ready-to-show", () => {

			if (win.isDestroyed() || action) return;
			win.show();
			win.focus();
		});
		try {
			await win.loadURL(extensionPageUrl(extension.id, page));
		} catch (err) {
			close();
			throw err;
		}
		if (action && !win.isDestroyed()) {

			applyPopupSize(win, await measurePopupContent(win), point, area);
			if (!win.isDestroyed()) {
				this.actionPopupShownAt.set(win, Date.now());
				win.show();
				win.focus();
			}
		}
		return true;
	}

	private async runPageCommand(script: string): Promise<string> {
		const contents = this.browser.getWebContents(this.browser.getActiveTabId() ?? "");
		if (!contents || contents.isDestroyed()) throw new Error("当前没有可操作的网页");
		const result: unknown = await contents.executeJavaScript(script, true);
		return typeof result === "string" ? result : "";
	}

	private async pageTranslateState(): Promise<{
		pageState?: string;
		done?: number;
		total?: number;
		failed?: number;
	} | null> {
		try {
			const raw = await this.runPageCommand(PAGE_TRANSLATE_STATE_SCRIPT);
			const parsed: unknown = raw ? JSON.parse(raw) : null;
			return parsed && typeof parsed === "object" ? (parsed as { pageState?: string }) : null;
		} catch {

			return null;
		}
	}

	private async copyPageMarkdown(): Promise<string> {
		const markdown = await this.runPageCommand(PAGE_MARKDOWN_SCRIPT);
		if (!markdown.trim()) throw new Error("当前页面没有可复制的正文");
		clipboard.writeText(markdown);
		return "已复制页面 Markdown";
	}

	private async showTabMenu(id: string, anchor: Record<string, unknown>): Promise<string | null> {
		const tabs = this.browser.getTabs();
		const tab = tabs.find((item) => item.id === id);
		if (!tab) throw new Error("Unknown tab");
		const webTab = isWebUrl(tab.url);
		let picked: string | null = null;
		const pick = (choice: string) => () => {
			picked = choice;
		};
		const template: Electron.MenuItemConstructorOptions[] = [
			{ id: "quote", label: "引用到输入框", enabled: webTab, click: pick("quote") },
			{ id: "copy-url", label: "复制链接", enabled: webTab, click: pick("copy-url") },
			{ type: "separator" },
			{ id: "reload", label: "重新加载", click: pick("reload") },
			{ id: "close", label: "关闭标签页", click: pick("close") },
			{ id: "close-others", label: "关闭其他标签页", enabled: tabs.length > 1, click: pick("close-others") },
		];
		const x = Number(anchor.x);
		const y = Number(anchor.y);
		const choice = await new Promise<string | null>((resolveMenu) => {
			Menu.buildFromTemplate(template).popup({
				window: this.window,
				...(Number.isFinite(x) && Number.isFinite(y) ? { x: Math.round(x), y: Math.round(y) } : {}),

				callback: () => resolveMenu(picked),
			});
		});
		if (choice === "quote") return this.quoteTabToAgent(tab);
		if (choice === "copy-url") {
			clipboard.writeText(tab.url);
			return "已复制链接";
		}
		if (choice === "reload") {

			this.browser.activateTab(id);
			this.browser.reload();
		}
		if (choice === "close") this.browser.closeTab(id);
		if (choice === "close-others") for (const item of tabs) if (item.id !== id) this.browser.closeTab(item.id);
		return null;
	}

	private quoteTabToAgent(tab: { id: string; url: string; title: string }): string {
		return this.sendBrowserReference({ tabId: tab.id, url: tab.url, title: tab.title || tab.url }, tab.url);
	}

	private quoteSelectionToAgent(contents: WebContents, raw: string): string {
		const text = String(raw || "")
			.trim()
			.slice(0, QUOTE_MAX_CHARS);
		if (!text) return "";
		const tab = this.browser.getTabs().find((item) => this.browser.getWebContents(item.id) === contents);
		return this.sendBrowserReference(
			{
				...(tab ? { tabId: tab.id, url: tab.url, title: tab.title || tab.url } : { url: contents.getURL() }),
				text,
			},
			text,
		);
	}

	private sendBrowserReference(payload: Record<string, unknown>, fallbackCopy: string): string {
		const target = this.agent?.webContents;
		if (!target || target.isDestroyed() || !this.agentReady) {
			clipboard.writeText(fallbackCopy);
			return "Agent 未就绪，已复制到剪贴板";
		}
		if (!this.agentReferenceReady) {
			clipboard.writeText(fallbackCopy);
			return "当前内核界面不支持引用（请升级内核后再试），已复制到剪贴板";
		}
		target.send("pi-desktop:browser-reference", payload);

		if (this.mode === "browser") this.setMode("split");
		return "已引用到 Agent 输入框";
	}

	private async showExtensionMenu(items: unknown[], anchor: Record<string, unknown>): Promise<string | null> {
		let picked: string | null = null;
		const template: Electron.MenuItemConstructorOptions[] = [];
		for (const raw of items.slice(0, 32)) {
			const item = object(raw);
			if (item.type === "separator") {
				template.push({ type: "separator" });
				continue;
			}
			const id = text(item.id);
			const label = text(item.label);
			if (!id || !label) continue;
			const checkbox = item.type === "checkbox";
			template.push({
				id,
				label,
				type: checkbox ? "checkbox" : "normal",
				checked: checkbox && item.checked === true,
				enabled: item.enabled !== false,
				click: () => {
					picked = id;
				},
			});
		}
		if (!template.length) return null;
		return await new Promise<string | null>((resolveMenu) => {
			const menu = Menu.buildFromTemplate(template);
			const x = Number(anchor.x);
			const y = Number(anchor.y);
			menu.popup({
				window: this.window,
				...(Number.isFinite(x) && Number.isFinite(y) ? { x: Math.round(x), y: Math.round(y) } : {}),

				callback: () => resolveMenu(picked),
			});
		});
	}

	private async installCrx(file: string): Promise<{ id: string; name: string; version: string }> {
		if (!/\.crx$/i.test(file)) throw new Error("Only .crx files can be installed this way");
		const buf = await readFile(file);
		const digest = createHash("sha256").update(buf).digest("hex").slice(0, 16);
		const root = this.extensionRoot();
		const target = join(root, `crx-${digest}`);
		const installed = await stat(target).then(
			(info) => info.isDirectory(),
			() => false,
		);
		if (!installed) {
			const staging = join(root, `.staging-${randomUUID()}`);
			await mkdir(root, { recursive: true });
			await rm(staging, { recursive: true, force: true });
			await mkdir(staging, { recursive: true });
			try {
				await extractCrxInto(buf, staging);
				await readCrxManifest(staging);
				await rename(staging, target);
			} catch (err) {
				await rm(staging, { recursive: true, force: true }).catch(() => {});
				throw err;
			}
		}

		await applyExtensionCompat(target).catch((err: Error) =>
			console.warn(`[desktop] [extensions] 兼容层写入失败：${err.message}`),
		);
		const loaded = await this.loadExtensionDir(target);
		this.scheduleNetworkRulesRefresh();
		return loaded;
	}

	private async installDroppedCrx(file: string): Promise<void> {
		try {
			const extension = await this.installCrx(file);
			await dialog.showMessageBox(this.window, {
				type: "info",
				message: `已安装扩展：${extension.name} ${extension.version}`,
				detail: extension.id,
			});
		} catch (err) {
			await dialog.showMessageBox(this.window, {
				type: "error",
				message: "安装 .crx 失败",
				detail: (err as Error).message,
			});
		}
	}

	private async restoreExtensions(): Promise<void> {
		await this.extensionBridgeReady;
		const root = this.extensionRoot();
		for (const record of await this.readInstalled()) {
			if (this.disposed) return;
			if (!record.enabled) continue;

			if (isInside(root, record.path) && (await compatVersionOf(record.path)) < COMPAT_VERSION) {
				await applyExtensionCompat(record.path).catch((err: Error) =>
					console.warn(`[desktop] [extensions] 兼容层升级失败（${record.path}）：${err.message}`),
				);
			}
			try {
				await this.browser.session.extensions.loadExtension(record.path);
			} catch (err) {
				console.warn(`[desktop] [extensions] 恢复扩展失败（${record.path}）：${(err as Error).message}`);
			}
		}

		this.scheduleNetworkRulesRefresh();
	}

	private totpEntries(): PublicTotpEntry[] {
		return this.browser.storage.listTotp().map(publicTotp);
	}

	private requireTotp(id: unknown): TotpEntry {
		const wanted = text(id);
		const entry = this.browser.storage.listTotp().find((item) => item.id === wanted);
		if (!entry) throw new Error("TOTP entry not found");
		return entry;
	}

	private async scanTotp(): Promise<{ url: string; uri: string }> {
		const contents = this.browser.getWebContents(this.browser.getActiveTabId() ?? "");
		if (!contents) throw new Error("Open the page showing the QR code first");
		const url = contents.getURL();
		const data = decodeQrNativeImage(await contents.capturePage());
		if (!data) throw new Error("No QR code found on this page (scroll it into view and retry)");

		parseOtpauth(data);
		return { url, uri: data };
	}

	private async importTotpImage(dataUrl: string): Promise<{ uri: string }> {
		if (!dataUrl.startsWith("data:image/")) throw new Error("Choose a QR code image file");
		const data = decodeQrNativeImage(nativeImage.createFromDataURL(dataUrl));
		if (!data) throw new Error("No QR code found in this image");
		parseOtpauth(data);
		return { uri: data };
	}

	private addTotp(uri: string, args: Record<string, unknown>): PublicTotpEntry[] {
		const storage = this.browser.storage;
		const entries = storage.listTotp();
		const entry = createTotpEntry(uri, {
			origin: typeof args.origin === "string" ? args.origin : "",
			order: entries.length,
		});
		if (typeof args.label === "string" && args.label.trim()) entry.label = args.label.trim();

		const duplicate = entries.find(
			(item) => item.secret === entry.secret && item.account === entry.account && item.issuer === entry.issuer,
		);
		if (duplicate) return entries.map(publicTotp);
		return storage.saveTotp([...entries, entry]).map(publicTotp);
	}

	private updateTotp(id: string, args: Record<string, unknown>): PublicTotpEntry[] {
		const storage = this.browser.storage;
		const entries = storage.listTotp();
		const entry = entries.find((item) => item.id === id);
		if (!entry) throw new Error("TOTP entry not found");
		if (typeof args.label === "string" && args.label.trim()) entry.label = args.label.trim();
		if (typeof args.origin === "string") entry.origin = normalizeOrigin(args.origin);
		return storage.saveTotp(entries).map(publicTotp);
	}

	private async openFile(args: Record<string, unknown>): Promise<unknown> {
		const chosen = await dialog.showOpenDialog(this.window, {
			properties: ["openFile"],
			...(args.category === "office"
				? {
						filters: [
							{ name: "Documents", extensions: ["docx", "xlsx", "pptx", "csv", "tsv", "txt", "md", "html", "pdf"] },
						],
					}
				: {}),
		});
		if (chosen.canceled || !chosen.filePaths[0]) return null;
		const path = await realpath(chosen.filePaths[0]);
		this.fileGrants.add(path);
		const page = args.category === "office" ? "office.html" : "workspace.html";
		const url = pathToFileURL(join(this.options.assetsDir, page));
		url.searchParams.set("path", path);
		this.browser.createTab(url.href);
		if (this.mode === "agent") this.setMode("browser");
		return { path, name: basename(path) };
	}

	private async readGrantedFile(path: string): Promise<unknown> {
		const actual = await this.grantedPath(path);
		const info = await stat(actual);
		if (!info.isFile() || info.size > MAX_FILE_BYTES) throw new Error("Files must be at most 32 MiB");
		const ext = extname(actual).toLowerCase();
		const data = await readFile(actual);
		const isText = TEXT_EXTENSIONS.has(ext);
		return {
			ok: true,
			path: actual,
			name: basename(actual),
			ext,
			size: data.byteLength,
			isText,
			...(isText ? { content: data.toString("utf8") } : { base64: data.toString("base64") }),
		};
	}

	private async saveGrantedFile(args: Record<string, unknown>): Promise<unknown> {
		let path = text(args.path);
		if (!path || args.saveAs === true) {
			const chosen = await dialog.showSaveDialog(this.window, { defaultPath: path || "document.txt" });
			if (chosen.canceled || !chosen.filePath) return null;
			path = resolve(chosen.filePath);
			if (!TEXT_EXTENSIONS.has(extname(path).toLowerCase()))
				throw new Error("Save text documents with a supported text extension");
			this.fileGrants.add(path);
		} else path = await this.grantedPath(path);
		if (!TEXT_EXTENSIONS.has(extname(path).toLowerCase()))
			throw new Error("Binary documents are read-only; export to a text format instead");
		const content = text(args.content);
		if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw new Error("Document is too large");
		const temp = `${path}.${randomUUID()}.tmp`;
		await writeFile(temp, content, { encoding: "utf8", mode: 0o600 });
		await rename(temp, path);
		this.fileGrants.add(await realpath(path));
		return { ok: true, path, name: basename(path) };
	}

	trustedContents(): WebContents[] {
		return [this.window.webContents, this.agent?.webContents].filter(
			(wc): wc is WebContents => !!wc && !wc.isDestroyed(),
		);
	}

	dispose(): void {
		this.networkRules.setRules([]);
		if (extensionHosts.get(this.browser.session) === this) extensionHosts.delete(this.browser.session);
		this.disposed = true;
		for (const win of this.extensionWindows.values()) if (!win.isDestroyed()) win.destroy();
		this.extensionWindows.clear();
		for (const win of this.extensionWins) if (!win.isDestroyed()) win.destroy();
		this.extensionWins.clear();
		for (const channel of this.ipcChannels) ipcMain.removeHandler(channel);
		this.browser.dispose();
		this.closePanelLayer();
		if (this.agent && !this.agent.webContents.isDestroyed()) this.agent.webContents.close();
		this.agent = null;
		this.agentReferenceReady = false;
		this.fileGrants.clear();
	}
}

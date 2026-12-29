import {
	call,
	element,
	button,
	iconButton,
	closeIcon,
	editIcon,
	folderIcon,
	input,
	label,
	empty,
	moreIcon,
	normalizeBookmarks,
	flattenBookmarks,
	webUrl,
	hostName,
	dateTime,
	notify,
	reportError,
	openUrl,
	type Bookmark,
	type HistoryEntry,
	type Settings,
} from "./common.js";
import { t, tf, type MessageKey } from "./i18n.js";
import {
	describeKernelEnvironment,
	describeKernelState,
	kernelActions,
	kernelEnvironmentActions,
	shouldOfferKernelUpgrade,
	kernelPersistenceHint,
	SHELL_CAPABILITY,
} from "../kernel-view.js";
import type { BrowserKernelState, KernelEnvironmentView } from "../contracts.js";
import { vaultPanel, type VaultTab } from "./vault.js";
import type {
	BrowserDesignDocument,
	BrowserDesignKind,
	BrowserPanel,
	BrowserPanelEvent,
	BrowserState,
} from "../contracts.js";

interface ImportSummary {
	imported: number;
	duplicate: number;
	skipped: number;
}
export type Panel = BrowserPanel;
let dialog: HTMLDialogElement | undefined;
let overlayOwned = false;
let release: Promise<unknown> = Promise.resolve();
let activePanel: Panel | undefined;
let currentState: BrowserState | undefined;
let revision = 0;

let layered = false;
let layerSize: { width: number; height: number } | undefined;
let layerObserver: ResizeObserver | undefined;
export function setPanelState(state: BrowserState): void {
	currentState = state;
}
export function panelIsOpen(): boolean {
	return !!dialog?.open;
}

export function usePanelLayer(): void {
	layered = true;
}
export async function closePanel(): Promise<void> {
	revision++;
	activePanel = undefined;
	document.removeEventListener("pointerdown", handleOutsidePointer, true);
	document.removeEventListener("keydown", handlePanelEscape, true);
	layerObserver?.disconnect();
	layerObserver = undefined;
	layerSize = undefined;
	const closing = dialog;
	dialog = undefined;
	closing?.close();
	closing?.remove();

	if (layered) {
		void call("panel", { open: false }).catch(() => undefined);
		return;
	}
	if (overlayOwned) {
		overlayOwned = false;
		release = call("overlay", { open: false });
		await release;
	}
}

function handleOutsidePointer(event: PointerEvent): void {
	const node = dialog;
	if (!node) return;
	const target = event.target instanceof Node ? event.target : null;
	if (target && node.contains(target)) return;

	if (target instanceof Element && target.closest(".pb-panel-toggle")) return;
	void closePanel().catch(reportError);
}

function handlePanelEscape(event: KeyboardEvent): void {
	if (event.key !== "Escape" || !dialog) return;
	event.preventDefault();
	event.stopPropagation();
	void closePanel().catch(reportError);
}
let pendingPanel: Promise<void> = Promise.resolve();
export function showPanel(panel: Panel, options?: { tab?: VaultTab }): Promise<void> {
	const opening = pendingPanel.then(() => (layered ? renderLayer(panel, options) : openPanel(panel, options)));
	pendingPanel = opening.catch(() => {});
	return opening;
}

export function showShellPanel(panel: Panel, tab?: VaultTab): Promise<void> {
	return call("panel", { open: true, panel, tab });
}
export function closeShellPanel(): Promise<void> {
	return call("panel", { open: false }).then(() => undefined);
}

function panelEvent(name: BrowserPanelEvent): void {
	window.dispatchEvent(new Event(name));
	if (layered) void call("panel", { event: name }).catch(() => undefined);
}

function createDialog(panel: Panel): { node: HTMLDialogElement; content: HTMLElement; actions: HTMLElement } {
	const compact = panel === "extensions";
	const node = element("dialog", `pb-dialog${compact ? " pb-dialog-compact" : ""}${layered ? " pb-dialog-layer" : ""}`);
	node.tabIndex = -1;
	node.setAttribute("aria-labelledby", "pb-panel-heading");
	const header = element("header", "pb-dialog-header");
	const title = element("h2", "", t(panel));
	title.id = "pb-panel-heading";
	const actions = element("div", "pb-dialog-actions");
	header.append(title, actions, iconButton(closeIcon(10), t("close"), closePanel));
	const content = element("div", "pb-dialog-content");
	content.append(empty(t("loading")));
	node.append(header, content);
	return { node, content, actions };
}
async function fillDialog(
	panel: Panel,
	content: HTMLElement,
	node: HTMLDialogElement,
	actions: HTMLElement,
	tab?: VaultTab,
): Promise<void> {

	actions.replaceChildren();
	try {
		if (panel === "bookmarks") await bookmarksPanel(content);
		if (panel === "history") await historyPanel(content);
		if (panel === "settings") await settingsPanel(content);
		if (panel === "downloads") await downloadsPanel(content);
		if (panel === "extensions") await extensionsPanel(content);
		if (panel === "vault") await vaultPanel(content, () => panelEvent("pb-vault-changed"), actions, { tab });
	} catch (error) {
		if (!node.isConnected) return;
		content.replaceChildren(
			empty(error instanceof Error ? error.message : t("error")),
			button(t("retry"), () => showPanelAgain(panel)),
		);
	}
	reportLayerSize();
}

function reportLayerSize(): void {
	if (!layered || !dialog) return;
	const box = dialog.getBoundingClientRect();
	const width = Math.ceil(box.width);
	const height = Math.ceil(box.height);
	if (width <= 0 || height <= 0) return;
	if (layerSize && layerSize.width === width && layerSize.height === height) return;
	layerSize = { width, height };
	void call("panel", { size: layerSize }).catch(() => undefined);
}

async function renderLayer(panel: Panel, options?: { tab?: VaultTab }): Promise<void> {
	layerObserver?.disconnect();
	layerObserver = undefined;
	dialog?.close();
	dialog?.remove();
	activePanel = panel;
	const { node, content, actions } = createDialog(panel);
	dialog = node;
	node.addEventListener("cancel", (event) => {
		event.preventDefault();
		void closePanel().catch(reportError);
	});
	document.addEventListener("keydown", handlePanelEscape, true);
	document.body.append(node);

	node.show();
	node.focus({ preventScroll: true });
	layerObserver = new ResizeObserver(() => reportLayerSize());
	layerObserver.observe(node);
	await fillDialog(panel, content, node, actions, options?.tab);
}
async function openPanel(panel: Panel, options?: { tab?: VaultTab }): Promise<void> {
	if (dialog?.open && activePanel === panel) {
		await closePanel();
		return;
	}
	await closePanel();
	await release;
	const version = ++revision;
	await call("overlay", { open: true });
	if (version !== revision) {
		await call("overlay", { open: false });
		return;
	}
	overlayOwned = true;
	activePanel = panel;
	const { node, content, actions } = createDialog(panel);
	dialog = node;
	node.addEventListener("cancel", (event) => {
		event.preventDefault();
		void closePanel().catch(reportError);
	});
	document.addEventListener("pointerdown", handleOutsidePointer, true);
	document.addEventListener("keydown", handlePanelEscape, true);
	document.body.append(node);

	node.show();
	node.focus({ preventScroll: true });
	await fillDialog(panel, content, node, actions, options?.tab);
}
async function showPanelAgain(panel: Panel): Promise<void> {
	await closePanel();
	await showPanel(panel);
}
function toolbar(...nodes: HTMLElement[]): HTMLElement {
	const row = element("div", "pb-toolbar");
	row.append(...nodes);
	return row;
}
function details(primary: string, secondary: string): HTMLElement {
	const node = element("div", "pb-item-details");
	node.append(element("strong", "", primary), element("span", "pb-muted", secondary));
	return node;
}
async function visit(url: string, newTab = false): Promise<void> {
	if (!webUrl(url)) throw new Error(t("invalidUrl"));

	await openUrl(url, newTab);
	await closePanel();
}
async function bookmarksPanel(container: HTMLElement): Promise<void> {
	let bookmarks = normalizeBookmarks(await call("bookmarks.list"));
	let path: Bookmark[] = [];
	let query = "";
	const list = element("div", "pb-list");
	const editor = element("section", "pb-editor-inline");
	editor.hidden = true;
	const search = input("", "search", t("filter"));
	search.setAttribute("aria-label", t("filter"));
	const crumb = element("div", "pb-breadcrumb");
	const current = (): Bookmark[] => (path.length ? (path[path.length - 1].children ||= []) : bookmarks);
	async function persist(): Promise<void> {
		await call("bookmarks.save", { bookmarks });
		panelEvent("pb-bookmarks-changed");
	}
	function showEditor(item?: Bookmark, folder = false): void {
		editor.hidden = false;
		editor.replaceChildren();
		const name = input(item?.name || "");
		name.required = true;
		const url = input(
			item?.url || currentState?.tabs.find((tab) => tab.id === currentState?.activeTabId)?.url || "",
			"url",
		);
		const form = element("form", "pb-form");
		const isFolder = item?.type === "folder" || folder;
		form.append(label(t("name"), name));
		if (!isFolder) form.append(label(t("url"), url));
		const save = button(t("save"), () => {}, "pb-primary");
		save.type = "submit";
		form.append(
			toolbar(
				save,
				button(t("cancel"), () => {
					editor.hidden = true;
				}),
			),
		);
		form.addEventListener("submit", (event) => {
			event.preventDefault();
			void (async () => {
				if (!name.value.trim() || (!isFolder && !webUrl(url.value.trim()))) {
					notify(t("required"), true);
					return;
				}
				const previous = structuredClone(bookmarks);
				if (item) {
					item.name = name.value.trim();
					if (!isFolder) item.url = webUrl(url.value.trim())!;
				} else
					current().push({
						name: name.value.trim(),
						type: isFolder ? "folder" : "link",
						...(isFolder ? { children: [] } : { url: webUrl(url.value.trim())! }),
					});
				try {
					await persist();
					editor.hidden = true;
					render();
				} catch (error) {
					bookmarks = previous;
					path = [];
					render();
					throw error;
				}
			})().catch(reportError);
		});
		editor.append(form);
		name.focus();
	}
	function render(): void {
		list.replaceChildren();
		crumb.replaceChildren();
		crumb.append(
			button(t("root"), () => {
				path = [];
				query = "";
				search.value = "";
				render();
			}),
		);
		path.forEach((folder, index) =>
			crumb.append(
				element("span", "", "/"),
				button(folder.name, () => {
					path = path.slice(0, index + 1);
					render();
				}),
			),
		);
		const source = query
			? flattenBookmarks(bookmarks).filter((item) => `${item.name} ${item.url}`.toLocaleLowerCase().includes(query))
			: current();
		if (!source.length) list.append(empty(query ? t("empty") : t("bookmarkFolderEmpty")));
		for (const item of source) {
			const row = element("div", "pb-list-item");
			const opener = button(
				"",
				async () => {
					if (item.type === "folder") {
						path.push(item);
						render();
					} else await visit(item.url || "");
				},
				"pb-item-open",
			);
			const symbol = element("span", "pb-item-symbol");
			if (item.type === "folder") {
				symbol.append(folderIcon(14));
			} else {
				symbol.textContent = item.char || item.name.slice(0, 1).toUpperCase();
			}
			opener.append(
				symbol,
				details(
					item.name,
					item.type === "folder" ? `${item.children?.length || 0} · ${t("bookmarks")}` : item.url || "",
				),
			);
			row.append(
				opener,
				iconButton(editIcon(12), t("edit"), () => showEditor(item)),
				iconButton(closeIcon(8), t("delete"), async () => {
					const confirmation = element("div", "pb-confirm");
					confirmation.append(
						element("span", "", t("confirmDelete")),
						button(t("yesDelete"), async () => {
							const previous = structuredClone(bookmarks);
							const remove = (items: Bookmark[]): boolean => {
								const index = items.indexOf(item);
								if (index >= 0) {
									items.splice(index, 1);
									return true;
								}
								return items.some((node) => node.children && remove(node.children));
							};
							remove(bookmarks);
							try {
								await persist();
								render();
							} catch (error) {
								bookmarks = previous;
								path = [];
								render();
								throw error;
							}
						}),
						button(t("cancel"), render),
					);
					row.replaceChildren(confirmation);
				}),
			);
			list.append(row);
		}
	}
	search.addEventListener("input", () => {
		query = search.value.trim().toLocaleLowerCase();
		render();
	});

	const importButton = button(t("bookmarkImport"), () => {
		void (async () => {
			importButton.disabled = true;
			try {
				const summary = await call<ImportSummary | null>("bookmarks.import", {
					folderName: `${t("bookmarkImportFolder")} ${new Date().toLocaleDateString()}`,
				});
				if (!summary) return;
				bookmarks = normalizeBookmarks(await call("bookmarks.list"));
				path = [];
				query = "";
				search.value = "";
				render();
				panelEvent("pb-bookmarks-changed");
				if (!summary.imported) {
					notify(t("bookmarkImportEmpty"), true);
					return;
				}
				notify(
					tf("bookmarkImportDone", {
						imported: summary.imported,
						duplicate: summary.duplicate,
						skipped: summary.skipped,
					}),
				);
			} finally {
				importButton.disabled = false;
			}
		})().catch(reportError);
	});
	container.replaceChildren(
		element("p", "pb-muted", t("bookmarkHelp")),
		toolbar(
			search,
			button(t("add"), () => showEditor()),
			button(t("newFolder"), () => showEditor(undefined, true)),
			importButton,
		),
		crumb,
		editor,
		list,
	);
	render();
}
async function historyPanel(container: HTMLElement): Promise<void> {
	const history = await call<HistoryEntry[]>("history.list");
	const search = input("", "search", t("filter"));
	search.setAttribute("aria-label", t("filter"));
	const list = element("div", "pb-list");
	function render(): void {
		list.replaceChildren();
		const query = search.value.toLocaleLowerCase();
		const entries = history.filter((item) => `${item.title} ${item.url}`.toLocaleLowerCase().includes(query));
		for (const entry of entries) {
			const row = button("", () => visit(entry.url), "pb-list-item pb-history-item");
			row.append(
				details(entry.title || hostName(entry.url), entry.url),
				element("time", "pb-muted", dateTime(entry.visitedAt)),
			);
			list.append(row);
		}
		if (!entries.length) list.append(empty(t("noHistory")));
	}
	search.addEventListener("input", render);
	container.replaceChildren(search, list);
	render();
}

async function kernelSectionView(): Promise<HTMLElement> {
	const section = element("section", "pb-section");
	const status = element("p", "pb-muted");
	const detail = element("p", "pb-muted");
	const warning = element("p", "pb-muted");
	warning.hidden = true;
	const platform = window.piDesktop?.platform ?? "win32";
	let current: BrowserKernelState | null = null;

	const installButton = button(t("kernelInstall"), () => void runAction("kernel.install"));
	const terminalHint = element("p", "pb-muted");
	terminalHint.hidden = true;
	const terminalCommand = element("code", "pb-muted");
	terminalCommand.hidden = true;
	const restartButton = button(t("kernelRestart"), () => void runAction("kernel.restart"));
	const envLine = element("p", "pb-muted");
	envLine.hidden = true;
	const upgradeButton = button(t("kernelUpgrade"), () => void runAction("kernel.upgrade"));
	upgradeButton.hidden = true;
	const installNodeButton = button(t("kernelInstallNode"), () => void runAction("kernel.installNode"));
	installNodeButton.hidden = true;

	const applyActions = (state: BrowserKernelState | null): void => {
		const actions = kernelActions({ state, platform, shellCapability: SHELL_CAPABILITY });
		installButton.hidden = actions.install.kind !== "enabled";
		restartButton.hidden = actions.restart.kind !== "enabled";
		const terminal = actions.install.kind === "terminal";
		terminalHint.hidden = !terminal;
		terminalCommand.hidden = !terminal;
		if (terminal) {
			terminalHint.textContent = t("kernelTerminalHint");
			terminalCommand.textContent = actions.install.command ?? "";
		}
		warning.hidden = actions.warning !== "min-shell-above";
		if (!warning.hidden) warning.textContent = t("kernelMinShellWarning");

		const compat = state?.compat;
		if (compat && compat.kind !== "ok" && compat.message) {
			warning.hidden = false;
			warning.textContent = `⚠ ${compat.message}`;
		}
	};

	const show = (state: BrowserKernelState | null): void => {
		current = state;
		if (!state) {
			status.textContent = t("disconnected");
			detail.textContent = "";
			applyActions(null);
			return;
		}
		status.textContent = describeKernelState(state);
		detail.textContent = kernelPersistenceHint(state);
		applyActions(state);
	};
	const refresh = async (): Promise<void> => {
		try {
			show(await call<BrowserKernelState | null>("kernel.status"));
		} catch (error) {
			reportError(error);
		}
		void refreshEnv();
	};
	const SUCCESS_TEXT: Partial<Record<string, MessageKey>> = {
		"kernel.install": "kernelInstalled",
		"kernel.restart": "kernelRestarted",
		"kernel.upgrade": "kernelUpgraded",
		"kernel.installNode": "kernelNodeInstalled",
	};
	const refreshEnv = async (): Promise<void> => {
		try {
			const env = await call<KernelEnvironmentView>("kernel.env");
			envLine.textContent = describeKernelEnvironment(env);
			envLine.hidden = !envLine.textContent;
			const actions = kernelEnvironmentActions(env);

			upgradeButton.hidden = !shouldOfferKernelUpgrade(env, current);
			installNodeButton.hidden = !actions.installNode;
		} catch {

		}
	};
	let busy = false;
	const runAction = async (
		action: "kernel.install" | "kernel.restart" | "kernel.upgrade" | "kernel.installNode",
	): Promise<void> => {
		if (busy) return;
		busy = true;
		detail.textContent = t("kernelBusy");
		try {
			const result = await call<{ ok: boolean; message: string }>(action);
			if (result?.ok) notify(SUCCESS_TEXT[action] ? t(SUCCESS_TEXT[action]!) : t("kernelRestarted"));
			else detail.textContent = [t("kernelFailed"), String(result?.message ?? "")].filter(Boolean).join("：");
		} catch (error) {
			detail.textContent = [t("kernelFailed"), error instanceof Error ? error.message : ""].filter(Boolean).join("：");
		} finally {
			busy = false;
			await refresh();
		}
	};
	section.append(
		element("h3", "", t("kernelTitle")),
		element("p", "pb-muted", t("kernelHelp")),
		status,
		detail,
		warning,
		toolbar(installButton, restartButton, upgradeButton, installNodeButton),
		envLine,
		terminalHint,
		terminalCommand,
	);
	void current;
	await refresh();
	return section;
}

async function settingsPanel(container: HTMLElement): Promise<void> {
	const settings = await call<Settings>("settings.get");
	const form = element("form", "pb-form");
	const engine = element("select", "pb-input");
	for (const [value, text] of [
		["bing", "Bing"],
		["google", "Google"],
		["baidu", "Baidu"],
		["duckduckgo", "DuckDuckGo"],
	]) {
		const option = element("option", "", text);
		option.value = value;
		engine.append(option);
	}
	engine.value = settings.searchEngine || "bing";
	const openMode = element("select", "pb-input");
	for (const [value, text] of [
		["current", t("currentTab")],
		["new", t("anotherTab")],
	]) {
		const option = element("option", "", text);
		option.value = value;
		openMode.append(option);
	}
	openMode.value = settings.newTabOpenMode === "current" ? "current" : "new";
	const startupMode = element("select", "pb-input");
	for (const value of ["agent", "browser", "split"] as const) {
		const option = element("option", "", t(value));
		option.value = value;
		startupMode.append(option);
	}
	startupMode.value =
		settings.defaultMode === "browser" || settings.defaultMode === "split" ? settings.defaultMode : "agent";
	const agentUrl = input(settings.agentUrl || currentState?.agentUrl || "", "url", "http://127.0.0.1:3000");

	const translateEngine = element("select", "pb-input");
	for (const [value, text] of [
		["tencent", t("translateTencent")],
		["google", t("translateGoogle")],
	]) {
		const option = element("option", "", text);
		option.value = value;
		translateEngine.append(option);
	}
	translateEngine.value = settings.translateEngine === "google" ? "google" : "tencent";
	const translateTarget = element("select", "pb-input");
	for (const [value, text] of [
		["zh-CN", "简体中文 / zh-CN"],
		["zh-TW", "繁體中文 / zh-TW"],
		["en", "English / en"],
		["ja", "日本語 / ja"],
		["ko", "한국어 / ko"],
		["fr", "Français / fr"],
		["de", "Deutsch / de"],
		["es", "Español / es"],
		["ru", "Русский / ru"],
		["pt", "Português / pt"],
		["it", "Italiano / it"],
		["tr", "Türkçe / tr"],
	]) {
		const option = element("option", "", text);
		option.value = value;
		translateTarget.append(option);
	}
	translateTarget.value = typeof settings.translateTarget === "string" ? settings.translateTarget : "zh-CN";

	const translateAutoPrompt = input("", "checkbox");
	translateAutoPrompt.checked = settings.translateAutoPrompt !== false;
	const translateAutoPromptRow = element("label", "pb-switch");
	translateAutoPromptRow.append(translateAutoPrompt, element("span", "", t("translateAutoPrompt")));
	const connection = element(
		"p",
		"pb-muted",
		currentState?.agentError || t(currentState?.agentReady ? "connected" : "disconnected"),
	);
	const save = button(t("save"), () => {}, "pb-primary");
	save.type = "submit";
	const permissions = element("section", "pb-section");
	permissions.append(element("h3", "", t("aiAccess")), element("p", "pb-muted", t("aiAccessHelp")));
	const switches = new Map<string, HTMLInputElement>();
	for (const key of ["aiControl", "allowShot", "allowEval"] as const) {
		const control = input("", "checkbox");
		control.checked = settings[key] !== false;
		const row = element("label", "pb-switch");
		row.append(control, element("span", "", t(key)));
		permissions.append(row);
		switches.set(key, control);
	}
	const pageScripts = element("section", "pb-section");
	const allowScripts = input("", "checkbox");
	allowScripts.checked = settings.allowScripts !== false;
	const allowScriptsRow = element("label", "pb-switch");
	allowScriptsRow.append(allowScripts, element("span", "", t("allowScripts")));
	const scriptList = element("div", "pb-list");
	pageScripts.append(
		element("h3", "", t("pageScripts")),
		element("p", "pb-muted", t("pageScriptsHelp")),
		allowScriptsRow,
		scriptList,
	);
	form.append(
		label(t("searchEngine"), engine),
		element("p", "pb-muted", t("engineHelp")),
		label(t("openMode"), openMode),
		label(t("startupMode"), startupMode),
		element("p", "pb-muted", t("startupModeHelp")),
		permissions,
		pageScripts,
		save,
	);
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		void call("settings.save", {
			settings: {
				searchEngine: engine.value,
				newTabOpenMode: openMode.value,
				defaultMode: startupMode.value,
				translateEngine: translateEngine.value,
				translateTarget: translateTarget.value,
				translateAutoPrompt: translateAutoPrompt.checked,
				allowScripts: allowScripts.checked,
				...Object.fromEntries([...switches].map(([key, control]) => [key, control.checked])),
			},
		})
			.then(() => {
				panelEvent("pb-settings-changed");
				notify(t("saved"));
			})
			.catch(reportError);
	});
	const agentSection = element("section", "pb-section");
	agentSection.append(
		element("h3", "", t("agent")),
		element("p", "pb-muted", t("agentHelp")),
		label(t("agentAddress"), agentUrl),
		toolbar(
			button(t("connect"), async () => {
				const url = webUrl(agentUrl.value.trim());
				if (!url) throw new Error(t("invalidAgent"));
				connection.textContent = t("connecting");
				try {
					await call("agent.connect", { url });
					connection.textContent = t("connected");
				} catch (error) {
					connection.textContent = error instanceof Error ? error.message : t("disconnected");
					throw error;
				}
			}),
		),
		connection,
	);
	const kernelSection = await kernelSectionView();
	const importing = element("section", "pb-section");
	importing.append(
		element("h3", "", t("importData")),
		element("p", "pb-muted", t("importHelp")),
		button(t("importData"), async () => {

			const result = await call("data.import");
			if (result !== false && result !== null) {
				panelEvent("pb-bookmarks-changed");
				panelEvent("pb-settings-changed");
				notify(t("imported"));
			}
		}),
	);
	const vault = element("section", "pb-section");

	const translateSection = element("section", "pb-section");
	translateSection.append(
		element("h3", "", t("translate")),
		element("p", "pb-muted", t("translateEngineHelp")),
		label(t("translateEngine"), translateEngine),
		label(t("translateTarget"), translateTarget),
		translateAutoPromptRow,
	);
	const design = element("section", "pb-section");
	design.append(
		element("h3", "", t("design")),
		element("p", "pb-muted", t("designHelp")),
		await designEditor("newtab"),
		await designEditor("theme"),
	);
	const extensions = element("section", "pb-section");
	extensions.append(
		element("h3", "", t("extensions")),
		element("p", "pb-muted", t("extensionHelp")),
		button(t("manageExtensions"), () => showPanel("extensions")),
	);
	container.replaceChildren(
		form,
		agentSection,
		translateSection,
		kernelSection,
		vault,
		design,
		extensions,
		importing,
		element("p", "pb-muted", t("shortcuts")),
		element("small", "pb-muted", t("language")),
	);
	await Promise.all([vaultSection(vault), pageScriptsSection(scriptList)]);
}

async function designEditor(kind: BrowserDesignKind): Promise<HTMLElement> {
	const wrap = element("div", "pb-design");
	const title = kind === "newtab" ? t("designNewTab") : t("designTheme");
	const status = element("p", "pb-muted");
	const starterHint = element("p", "pb-muted", t("designStarterHint"));
	const area = element("textarea", "pb-input pb-code");
	area.spellcheck = false;
	area.rows = kind === "newtab" ? 14 : 8;
	area.setAttribute("aria-label", title);
	const show = (doc: BrowserDesignDocument): void => {
		area.value = doc.content;
		starterHint.hidden = !doc.starter;
		status.textContent = [
			doc.status.custom ? t("designCustom") : t("designDefault"),
			doc.status.custom ? `${Math.max(1, Math.round(doc.status.bytes / 1024))} KB` : "",
			doc.status.path,
		]
			.filter(Boolean)
			.join(" · ");
	};
	const refresh = async (): Promise<void> => show(await call<BrowserDesignDocument>("design.get", { kind }));
	wrap.append(
		element("strong", "", title),
		status,
		area,
		toolbar(
			button(t("save"), async () => {
				await call("design.save", { kind, content: area.value });
				await refresh();
				notify(t("designSaved"));
			}),

			button(t("designPreview"), () => void openUrl("newtab", true)),
			button(t("designReset"), async () => {
				if (!window.confirm(t("designResetConfirm"))) return;
				await call("design.reset", { kind });
				await refresh();
				notify(t("designResetDone"));
			}),
		),
		starterHint,
	);
	await refresh();
	return wrap;
}
 interface PageScript {
	id: string;
	name: string;
	matches: string[];
	code: string;
	css: string;
	runAt: "document-start" | "dom-ready";
	world: "main" | "isolated";
	spa: boolean;
	enabled: boolean;
	persistent: boolean;
	createdBy: "agent" | "user";
	createdAt: string;
	updatedAt: string;
}
async function pageScriptsSection(list: HTMLElement): Promise<void> {
	let scripts: PageScript[];
	try {
		scripts = await call<PageScript[]>("scripts.list");
	} catch (error) {
		list.replaceChildren(element("p", "pb-muted", error instanceof Error ? error.message : t("error")));
		return;
	}
	if (!list.isConnected) return;
	const render = (): void => {
		list.replaceChildren();
		for (const script of scripts)
			list.append(
				pageScriptRow(script, () => {
					scripts = scripts.filter((entry) => entry.id !== script.id);
					render();
				}),
			);
		if (!scripts.length) list.append(empty(t("pageScriptsEmpty")));
	};
	render();
}
function pageScriptRow(script: PageScript, onRemoved: () => void): HTMLElement {
	const row = element("div", "pb-list-item pb-script-item");
	const tags = element("div", "pb-script-tags");
	tags.append(
		element("span", "pb-badge", t(script.persistent ? "pageScriptPermanent" : "pageScriptTemporary")),
		element("span", "pb-badge", t(script.createdBy === "agent" ? "pageScriptSourceAgent" : "pageScriptSourceUser")),
	);
	if (script.runAt === "document-start") tags.append(element("span", "pb-badge", "document-start"));
	if (script.world === "isolated") tags.append(element("span", "pb-badge", "isolated"));
	const control = input("", "checkbox");
	control.checked = script.enabled;
	control.setAttribute("aria-label", script.name);
	control.title = script.name;
	control.addEventListener("change", () => {
		const enabled = control.checked;
		void call<boolean>("scripts.toggle", { id: script.id, enabled })
			.then((ok) => {
				if (!ok) throw new Error(t("error"));
				script.enabled = enabled;
			})
			.catch((error: unknown) => {
				control.checked = !enabled;
				reportError(error);
			});
	});
	const toggle = element("label", "pb-switch");
	toggle.append(control);
	const code = element("details", "pb-script-code-block");
	code.append(element("summary", "", t("showCode")));
	if (script.code) code.append(element("pre", "pb-script-code", script.code));
	if (script.css)
		code.append(element("div", "pb-muted", t("pageScriptCss")), element("pre", "pb-script-code", script.css));
	if (!script.code && !script.css) code.append(element("p", "pb-muted", t("empty")));
	row.append(
		details(script.name, script.matches.length ? script.matches.join(", ") : "*"),
		tags,
		toggle,
		iconButton(closeIcon(8), t("delete"), async () => {
			if (!(await call<boolean>("scripts.remove", { id: script.id }))) throw new Error(t("error"));
			onRemoved();
			notify(t("pageScriptRemoved"));
		}),
		code,
	);
	return row;
}
interface Credential {
	id: string;
	name: string;
	url: string;
	username: string;
	password: string;
	createdAt: string;
}

async function vaultSection(container: HTMLElement): Promise<void> {
	container.replaceChildren(
		element("h3", "", t("vault")),
		element("p", "pb-muted", t("vaultMovedHint")),
		button(t("openVault"), () => void showPanel("vault", { tab: "passwords" })),
	);
}

interface ExtensionEntry {
	path: string;
	enabled: boolean;
	id: string;
	name: string;
	version: string;

	popup?: string;

	options?: string;
}

function directoryName(path: string): string {
	return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

async function extensionsPanel(container: HTMLElement): Promise<void> {
	const list = element("div", "pb-list");
	async function refresh(): Promise<void> {
		const entries = await call<ExtensionEntry[]>("extensions.list");
		if (!list.isConnected) return;
		list.replaceChildren(...entries.map((entry) => extensionRow(entry, refresh)));
		if (!entries.length) list.append(empty(t("extensionEmpty")));
	}
	const install = async (kind: "load" | "crx", trigger: HTMLButtonElement): Promise<void> => {
		trigger.disabled = true;
		try {
			const installed = await call<{ name: string; version: string } | null>(
				kind === "load" ? "extensions.load" : "extensions.installCrx",
			);
			if (!installed) return;
			panelEvent("pb-extensions-changed");
			notify(`${t("crxInstalled")}: ${installed.name} ${installed.version}`);
			await refresh();
		} finally {

			trigger.disabled = false;
		}
	};
	const footer = element("div", "pb-extension-install");
	const loadBtn = button(t("loadExtension"), () => install("load", loadBtn));
	const crxBtn = button(t("installCrx"), () => install("crx", crxBtn));
	footer.append(loadBtn, crxBtn);
	container.replaceChildren(list, footer);
	await refresh();
}

async function openExtensionEntry(entry: ExtensionEntry, anchor: { x: number; y: number }): Promise<void> {
	if (!entry.enabled) {
		notify(t("extensionDisabledHint"), true);
		return;
	}
	if (!entry.popup && !entry.options) {
		notify(t("extensionPopupUnavailable"), true);
		return;
	}
	await openExtensionPage(entry, entry.popup ? "popup" : "options", anchor);
	await closePanel();
}

async function openExtensionPage(
	entry: ExtensionEntry,
	kind: "popup" | "options",
	anchor: { x: number; y: number },
): Promise<void> {
	const opened = await call<boolean>(kind === "popup" ? "extensions.openPopup" : "extensions.openOptions", {
		path: entry.path,
		anchor,
	});
	if (opened) return;
	notify(t(kind === "popup" ? "extensionPopupUnavailable" : "extensionOptionsUnavailable"), true);
}

function screenPoint(clientX: number, clientY: number): { x: number; y: number } {
	return { x: Math.round(window.screenX + clientX), y: Math.round(window.screenY + clientY) };
}

async function setExtensionEnabled(
	entry: ExtensionEntry,
	enabled: boolean,
	onChanged: () => Promise<void>,
): Promise<void> {
	await call<boolean>("extensions.toggle", { path: entry.path, enabled });
	panelEvent("pb-extensions-changed");
	notify(t(enabled ? "extensionEnabled" : "extensionDisabled"));
	await onChanged();
}

async function reloadExtension(entry: ExtensionEntry, onChanged: () => Promise<void>): Promise<void> {
	await call("extensions.reload", { path: entry.path });
	panelEvent("pb-extensions-changed");
	notify(t("extensionReloaded"));
	await onChanged();
}

async function removeExtension(entry: ExtensionEntry, onChanged: () => Promise<void>): Promise<void> {
	await call("extensions.remove", { path: entry.path });
	panelEvent("pb-extensions-changed");
	notify(t("extensionRemoved"));
	await onChanged();
}

async function extensionRowMenu(
	entry: ExtensionEntry,
	point: { x: number; y: number },
	onChanged: () => Promise<void>,
): Promise<void> {
	type MenuItem = {
		id?: string;
		label?: string;
		type?: "separator" | "checkbox";
		checked?: boolean;
	};
	const items: MenuItem[] = [];

	if (entry.id) {
		if (entry.popup) items.push({ id: "popup", label: t("openExtensionPopup") });
		if (entry.options) items.push({ id: "options", label: t("extensionOptions") });
		if (items.length) items.push({ type: "separator" });
	}
	items.push({
		id: "toggle",
		label: t(entry.enabled ? "disableExtension" : "enableExtension"),
		type: "checkbox",
		checked: entry.enabled,
	});
	if (entry.id) items.push({ id: "reload", label: t("reloadExtension") });
	items.push({ type: "separator" }, { id: "remove", label: t("removeExtension") });
	const choice = await call<string | null>("extensions.menu", { items, anchor: point });
	if (!choice) return;

	if (choice === "popup" || choice === "options") {
		await openExtensionPage(entry, choice, point);
		return await closePanel();
	}
	if (choice === "toggle") return await setExtensionEnabled(entry, !entry.enabled, onChanged);
	if (choice === "reload") return await reloadExtension(entry, onChanged);
	if (choice === "remove") return await removeExtension(entry, onChanged);
}

function extensionRow(entry: ExtensionEntry, onChanged: () => Promise<void>): HTMLElement {
	const row = element("div", "pb-list-item pb-extension-item");
	const name = entry.name || directoryName(entry.path);
	if (!entry.enabled) row.classList.add("pb-extension-off");
	const toggle = input("", "checkbox");
	toggle.checked = entry.enabled;
	toggle.setAttribute("aria-label", `${t(entry.enabled ? "disableExtension" : "enableExtension")}: ${name}`);
	toggle.addEventListener("change", () => {
		const enabled = toggle.checked;
		toggle.disabled = true;
		void setExtensionEnabled(entry, enabled, onChanged)
			.catch((error) => {

				toggle.checked = !enabled;
				reportError(error);
			})
			.finally(() => {
				toggle.disabled = false;
			});
	});
	const control = element("label", "pb-switch");
	control.append(toggle);

	let pressed: { x: number; y: number } | null = null;
	row.addEventListener("pointerdown", (event) => {
		pressed = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
	});
	const takeAnchor = (fallback: { x: number; y: number }): { x: number; y: number } => {
		const point = pressed;
		pressed = null;
		return point ? screenPoint(point.x, point.y) : fallback;
	};

	const opener = button(
		[
			element("strong", "pb-extension-name", name),
			element("span", "pb-extension-meta", entry.id ? entry.version : t("extensionNotLoaded")),
		],
		() => {
			const box = row.getBoundingClientRect();
			return openExtensionEntry(entry, takeAnchor(screenPoint(box.right, box.bottom + 4)));
		},
		"pb-extension-open",
	);
	opener.title = `${name}\n${entry.path}`;
	const more = iconButton(moreIcon(13), t("extensionActions"), () => {
		const box = more.getBoundingClientRect();
		return extensionRowMenu(entry, screenPoint(box.left, box.bottom + 4), onChanged);
	});
	more.classList.add("pb-extension-more");
	row.append(control, opener, more);

	row.addEventListener("contextmenu", (event) => {
		event.preventDefault();
		void extensionRowMenu(entry, screenPoint(event.clientX, event.clientY), onChanged).catch(reportError);
	});
	return row;
}
interface DownloadEntry {
	id: string;
	name?: string;
	filename?: string;
	path: string;
	url: string;
	receivedBytes: number;
	totalBytes: number;
	state: string;
}
async function downloadsPanel(container: HTMLElement): Promise<void> {
	const list = element("div", "pb-list");
	const render = async (): Promise<void> => {
		const entries = await call<DownloadEntry[]>("downloads.list");
		if (!container.isConnected) return;
		list.replaceChildren();
		for (const entry of entries) {
			const status: MessageKey =
				entry.state === "completed"
					? "complete"
					: entry.state === "cancelled"
						? "downloadCancelled"
						: entry.state === "interrupted"
							? "downloadFailed"
							: "downloading";
			const total = entry.totalBytes > 0 ? ` / ${Math.round(entry.totalBytes / 1024)} KB` : "";
			const row = element("div", "pb-list-item");
			row.append(
				details(
					entry.filename || entry.name || t("untitled"),
					`${t(status)} · ${Math.round(entry.receivedBytes / 1024)} KB${total}`,
				),
			);
			if (entry.state === "completed") {
				row.append(
					button(t("open"), () => call("download.open", { id: entry.id })),
					button(t("openFolder"), () => call("download.reveal", { id: entry.id })),
				);
			}
			list.append(row);
		}
		if (!entries.length) list.append(empty(t("noDownloads")));
	};
	container.replaceChildren(element("p", "pb-muted", t("downloadHelp")), button(t("reload"), render), list);
	await render();
}

export async function addCurrentBookmark(): Promise<void> {
	const state = currentState || (await call<BrowserState>("state"));
	const tab = state.tabs.find((tab) => tab.id === state.activeTabId);
	if (!tab || !webUrl(tab.url)) {
		await showShellPanel("bookmarks");
		return;
	}
	const bookmarks = normalizeBookmarks(await call("bookmarks.list"));
	if (flattenBookmarks(bookmarks).some((item) => item.url === tab.url)) {
		notify(t("bookmarkExists"));
		return;
	}
	bookmarks.push({ name: tab.title || hostName(tab.url), type: "link", url: tab.url });
	await call("bookmarks.save", { bookmarks });
	panelEvent("pb-bookmarks-changed");
	notify(t("bookmarkSaved"));
}

import type { KernelInstallKind, ServerMessage } from "../shared/protocol.js";

export type { KernelInstallKind };

export type BrowserPageRequest = Omit<Extract<ServerMessage, { type: "page_request" }>, "type" | "id">;
export type BrowserPageResult = { ok: true; result?: unknown } | { ok: false; error: string };
export type BrowserMode = "browser" | "agent" | "split";

export const BROWSER_EXTENSION_PARTITION = "pi-browser";

export interface BrowserTab {
	id: string;
	url: string;
	title: string;
	loading: boolean;
	canGoBack: boolean;
	canGoForward: boolean;
	internal: boolean;

	favicon?: string;
}

export interface BrowserState {
	mode: BrowserMode;
	splitRatio: number;
	activeTabId: string | null;
	tabs: BrowserTab[];
	agentUrl: string;
	agentReady: boolean;
	agentError?: string;

	kernel?: BrowserKernelState;

	kernelMissing?: { nodeOk: boolean; nodeVersion: string | null; platform: string };

	kernelRepair?: { message: string };
}

export interface BrowserKernelState {
	mode: "external" | "local";
	reason: "external-reachable" | "no-external-configured" | "external-unreachable";
	url: string;
	reachable: boolean;
	version?: string;
	installKind?: KernelInstallKind;
	supervisor: string | null;

	serviceName?: string | null;
	uptimeMs?: number;

	minShell?: number;

	protocol?: number;

	webBuild?: "ok" | "missing";

	compat?: { kind: "ok" | "upgrade-kernel" | "upgrade-shell" | "unknown-kernel"; message: string };
	error?: string;
}

export interface KernelEnvironmentView {
	node: { ok: boolean; version: string };
	global: { installed: boolean; version?: string; latest?: string; upgradeCommand: string; canUpgrade: boolean };
	service: { state: "installed" | "absent" | "unknown" };

	nodeInstall: { command: string; url: string; canRun: boolean };
}

export const BROWSER_PANELS = ["bookmarks", "history", "settings", "downloads", "extensions", "vault"] as const;
export type BrowserPanel = (typeof BROWSER_PANELS)[number];

export const BROWSER_PANEL_EVENTS = [
	"pb-bookmarks-changed",
	"pb-settings-changed",
	"pb-extensions-changed",
	"pb-vault-changed",
] as const;
export type BrowserPanelEvent = (typeof BROWSER_PANEL_EVENTS)[number];

export const BROWSER_DESIGN_KINDS = ["newtab", "theme"] as const;
export type BrowserDesignKind = (typeof BROWSER_DESIGN_KINDS)[number];

export interface BrowserDesignStatus {
	kind: BrowserDesignKind;

	file: string;

	path: string;

	custom: boolean;
	bytes: number;
	updatedAt?: number;
	maxBytes: number;
}

export interface BrowserDesignDocument {
	status: BrowserDesignStatus;
	content: string;

	starter: boolean;
}

export interface BrowserHostBridge {
	version: 1;
	pageCall(request: BrowserPageRequest): Promise<BrowserPageResult>;
}

export type BrowserShellAction =
	| "state"

	| "focus"
	| "overlay"

	| "panel"
	| "downloads.list"

	| "design.status"
	| "design.get"
	| "design.save"
	| "design.reset"
	| "extensions.list"
	| "extensions.load"
	| "extensions.installCrx"
	| "extensions.toggle"
	| "extensions.remove"
	| "extensions.reload"
	| "extensions.openPopup"
	| "extensions.openOptions"
	| "extensions.menu"
	| "tabs.create"
	| "tabs.activate"
	| "tabs.close"

	| "tabs.menu"

	| "page.translate"

	| "page.translateState"
	| "page.markdown"
	| "navigate"
	| "back"
	| "forward"
	| "reload"

	| "devtools.toggle"
	| "mode"
	| "splitRatio"
	| "agent.connect"

	| "kernel.status"
	| "kernel.install"
	| "kernel.restart"

	| "kernel.env"
	| "kernel.upgrade"
	| "kernel.installNode"
	| "bookmarks.list"
	| "bookmarks.save"

	| "bookmarks.import"
	| "history.list"
	| "settings.get"
	| "settings.save"
	| "files.open"
	| "files.read"
	| "files.save"
	| "files.external"

	| "passwords.list"
	| "passwords.save"
	| "passwords.available"
	| "passwords.fill"
	| "passwords.reveal"
	| "passwords.upsert"
	| "passwords.remove"

	| "passwords.import"

	| "passkeys.list"
	| "passkeys.remove"

	| "totp.available"
	| "totp.list"
	| "totp.scan"
	| "totp.importImage"
	| "totp.add"
	| "totp.update"
	| "totp.reorder"
	| "totp.remove"
	| "totp.code"
	| "totp.export"
	| "totp.fill"
	| "data.import"
	| "scripts.list"
	| "scripts.toggle"
	| "scripts.remove"
	| "download.open"

	| "download.reveal";

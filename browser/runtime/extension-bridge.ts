import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Session } from "electron";

export const EXTENSION_BRIDGE_FILE = "__pi-extension-bridge.cjs";
export const EXTENSION_BRIDGE_PRELOAD_ID = "pi-extension-bridge";

export const EXTENSION_BRIDGE_SCRIPT = `// pi-web-ui extension bridge (auto-generated, do not edit)
(() => {
	const isExtensionContext =
		typeof location !== "undefined" && typeof location.protocol === "string" && location.protocol === "chrome-extension:";
	if (!isExtensionContext) return;
	let ipcRenderer;
	try {
		ipcRenderer = require("electron").ipcRenderer;
	} catch {
		return;
	}
	if (!ipcRenderer) return;
	const bridge = {
		captureVisibleTab: (options) => ipcRenderer.invoke("pi-browser:capture-visible-tab", options || {}),
	};
	try {
		const { contextBridge } = require("electron");
		contextBridge.exposeInMainWorld("__piExtensionBridge", bridge);
	} catch {
		try {
			globalThis.__piExtensionBridge = bridge;
		} catch {}
	}
})();
`;

export async function installExtensionBridge(session: Session, dataDir: string): Promise<void> {
	const file = join(dataDir, EXTENSION_BRIDGE_FILE);
	await mkdir(dataDir, { recursive: true });
	await writeFile(file, EXTENSION_BRIDGE_SCRIPT, "utf8");
	for (const type of ["frame", "service-worker"] as const) {
		try {
			session.registerPreloadScript({ id: `${EXTENSION_BRIDGE_PRELOAD_ID}-${type}`, type, filePath: file });
		} catch {

		}
	}
}

import { resolve } from "node:path";

export interface InstalledExtension {

	path: string;

	enabled: boolean;
}

export interface LoadedExtension {
	id: string;
	name: string;
	version: string;
	path: string;

	popup?: string;

	options?: string;
}

export interface ExtensionEntry extends LoadedExtension {
	enabled: boolean;
}

export function extensionPopupPath(manifest: unknown): string {
	const record = manifest && typeof manifest === "object" ? (manifest as Record<string, unknown>) : {};
	for (const key of ["action", "browser_action", "page_action"]) {
		const action = record[key];
		if (!action || typeof action !== "object") continue;
		const popup = (action as Record<string, unknown>).default_popup;
		const cleaned = typeof popup === "string" ? cleanExtensionPath(popup) : "";
		if (cleaned) return cleaned;
	}
	return "";
}

export function extensionOptionsPath(manifest: unknown): string {
	const record = manifest && typeof manifest === "object" ? (manifest as Record<string, unknown>) : {};
	const ui = record.options_ui;
	const embedded = ui && typeof ui === "object" ? (ui as Record<string, unknown>).page : undefined;
	const legacy = record.options_page;
	for (const candidate of [embedded, legacy]) {
		const cleaned = typeof candidate === "string" ? cleanExtensionPath(candidate) : "";
		if (cleaned) return cleaned;
	}
	return "";
}

export function extensionPageUrl(id: string, page: string): string {
	const cleaned = cleanExtensionPath(page);

	if (!/^[a-p]{16,64}$/.test(id) || !cleaned) throw new Error("Invalid extension page address");
	return `chrome-extension://${id}/${cleaned}`;
}

function cleanExtensionPath(value: string): string {
	const cleaned = value.trim().replace(/^\.\//, "").replace(/^\/+/, "");
	if (!cleaned || cleaned.includes("..") || /^[a-z][a-z\d+.-]*:/i.test(cleaned)) return "";
	return cleaned;
}

function pathKey(path: string): string {
	const absolute = resolve(path);
	return process.platform === "win32" ? absolute.toLowerCase() : absolute;
}

export function parseInstalledExtensions(raw: unknown): InstalledExtension[] {
	const list: InstalledExtension[] = [];
	const seen = new Set<string>();
	for (const item of Array.isArray(raw) ? raw : []) {
		const record: Record<string, unknown> | undefined =
			typeof item === "string"
				? { path: item }
				: item && typeof item === "object"
					? (item as Record<string, unknown>)
					: undefined;
		const path = typeof record?.path === "string" ? record.path.trim() : "";
		if (!path) continue;
		const key = pathKey(path);
		if (seen.has(key)) continue;
		seen.add(key);
		list.push({ path: resolve(path), enabled: record?.enabled !== false });
	}
	return list;
}

export function upsertInstalledExtension(
	list: InstalledExtension[],
	path: string,
	enabled: boolean,
): InstalledExtension[] {
	const key = pathKey(path);
	const absolute = resolve(path);
	if (!list.some((item) => pathKey(item.path) === key)) return [...list, { path: absolute, enabled }];
	return list.map((item) => (pathKey(item.path) === key ? { path: absolute, enabled } : item));
}

export function removeInstalledExtension(list: InstalledExtension[], path: string): InstalledExtension[] {
	const key = pathKey(path);
	return list.filter((item) => pathKey(item.path) !== key);
}

export function mergeExtensionList(installed: InstalledExtension[], loaded: LoadedExtension[]): ExtensionEntry[] {
	const entries: ExtensionEntry[] = [];
	const seen = new Set<string>();
	for (const extension of loaded) {
		const key = pathKey(extension.path);
		if (seen.has(key)) continue;
		seen.add(key);
		entries.push({ ...extension, enabled: true });
	}
	for (const record of installed) {
		const key = pathKey(record.path);
		if (seen.has(key)) continue;
		seen.add(key);
		entries.push({
			id: "",
			name: "",
			version: "",
			path: record.path,
			enabled: record.enabled,
			popup: "",
			options: "",
		});
	}
	return entries;
}

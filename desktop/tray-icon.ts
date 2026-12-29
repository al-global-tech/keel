import { join } from "node:path";

export function trayIconFiles(platform: NodeJS.Platform): string[] {
	return platform === "darwin"
		? ["trayTemplate.png", "icon-192.png"]
		: ["tray.png", "trayTemplate.png", "icon-192.png"];
}

export function trayIconCandidates(
	platform: NodeJS.Platform,
	resourcesPath: string | undefined,
	here: string,
): string[] {
	const dirs = [
		...(resourcesPath ? [join(resourcesPath, "tray")] : []),
		join(here, "..", "..", "desktop", "assets"),
		join(here, "..", "web", "dist", "icons"),
		join(here, "..", "web", "public", "icons"),
	];
	return dirs.flatMap((dir) => trayIconFiles(platform).map((name) => join(dir, name)));
}

export function isTemplateTrayIcon(path: string): boolean {
	return /(^|[\\/])[^\\/]*Template(@2x)?\.png$/i.test(path);
}

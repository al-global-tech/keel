import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isTemplateTrayIcon, trayIconCandidates } from "./tray-icon.js";

const ROOT = resolve(__dirname, "..");
const ASSETS = join(ROOT, "desktop", "assets");

const HERE = join(ROOT, "dist", "desktop");

function pngSize(path: string): { width: number; height: number } {
	const buf = readFileSync(path);
	expect(buf.subarray(1, 4).toString("latin1")).toBe("PNG");
	return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe("托盘图标", () => {
	it("打包后先找 resources/tray，且 macOS 第一顺位是模板图", () => {
		const candidates = trayIconCandidates("darwin", "/Applications/keel.app/Contents/Resources", HERE);
		expect(candidates[0].replace(/\\/g, "/")).toBe("/Applications/keel.app/Contents/Resources/tray/trayTemplate.png");
		expect(candidates.some((path) => path.endsWith(join("desktop", "assets", "trayTemplate.png")))).toBe(true);
	});

	it("非 macOS 先找彩色小图", () => {
		const candidates = trayIconCandidates("win32", undefined, HERE);
		expect(candidates[0]).toBe(join(ASSETS, "tray.png"));
	});

	it("模板图按文件名识别（决定是否交给系统反色）", () => {
		expect(isTemplateTrayIcon(join(ASSETS, "trayTemplate.png"))).toBe(true);
		expect(isTemplateTrayIcon(join(ASSETS, "trayTemplate@2x.png"))).toBe(true);
		expect(isTemplateTrayIcon(join(ASSETS, "tray.png"))).toBe(false);
	});

	it("桌面素材目录里的图标齐备且尺寸对（18pt 模板图 + 36px @2x + 32px 彩图）", () => {
		expect(pngSize(join(ASSETS, "trayTemplate.png"))).toEqual({ width: 18, height: 18 });
		expect(pngSize(join(ASSETS, "trayTemplate@2x.png"))).toEqual({ width: 36, height: 36 });
		expect(pngSize(join(ASSETS, "tray.png"))).toEqual({ width: 32, height: 32 });
	});

	it("electron-builder 把桌面素材挂到 resources/tray（否则装好的壳里找不到图标）", () => {
		const yml = readFileSync(join(ROOT, "desktop", "electron-builder.yml"), "utf8");
		expect(yml).toMatch(/extraResources:[\s\S]*from:\s*desktop\/assets[\s\S]*to:\s*tray/);

		expect(existsSync(join(ASSETS, "trayTemplate.png"))).toBe(true);
	});
});

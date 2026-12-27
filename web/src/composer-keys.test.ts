import { describe, expect, it } from "vitest";
import { resolveEnterAction } from "./composer-keys.js";

describe("输入框 Enter 动作判定（桌面 Enter 发送 / 触屏 Mod+Enter 默认）", () => {
	it("桌面默认：Enter 发送、Shift+Enter 换行", () => {
		expect(resolveEnterAction({ key: "Enter", isTouch: false })).toBe("send");
		expect(resolveEnterAction({ key: "Enter", shiftKey: true, isTouch: false })).toBe("newline");
	});

	it("触屏默认：裸 Enter 换行，Ctrl/Cmd+Enter 发送（避免手机键盘误发）", () => {
		expect(resolveEnterAction({ key: "Enter", isTouch: true })).toBe("newline");
		expect(resolveEnterAction({ key: "Enter", ctrlKey: true, isTouch: true })).toBe("send");
		expect(resolveEnterAction({ key: "Enter", metaKey: true, isTouch: true })).toBe("send");
	});

	it("显式偏好 mod-enter 时不因 Ctrl+Shift 组合误发", () => {
		expect(resolveEnterAction({ key: "Enter", ctrlKey: true, shiftKey: true, pref: "mod-enter", isTouch: false })).toBe(
			"newline",
		);
		expect(resolveEnterAction({ key: "Enter", ctrlKey: true, pref: "mod-enter", isTouch: false })).toBe("send");
	});

	it("非 Enter 按键一律忽略", () => {
		expect(resolveEnterAction({ key: "a", isTouch: false })).toBe("ignore");
		expect(resolveEnterAction({ key: "Escape", isTouch: false })).toBe("ignore");
	});
});

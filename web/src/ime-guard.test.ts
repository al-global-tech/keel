import { describe, expect, it } from "vitest";
import { IME_COMPOSITION_END_GRACE_MS, isImeComposingKey } from "./ime-guard.js";

describe("IME 输入守卫：候选词未上屏时 Enter 不能当作发送", () => {
	it("原生 composition 期间（isComposing=true）的按键判为组合输入", () => {
		expect(isImeComposingKey({ key: "Enter", isComposing: true } as never)).toBe(true);
	});

	it("兼容只给 Windows VK 229 的旧事件模型", () => {
		expect(isImeComposingKey({ isComposing: false, keyCode: 229 })).toBe(true);
	});

	it("compositionend 后极短宽限期内的 Enter（部分中文输入法选词会先结束组合再发 keydown）也不发送", () => {
		const endedAt = 10_000;
		expect(isImeComposingKey({ keyCode: 13 }, endedAt, endedAt + 1)).toBe(true);
		expect(isImeComposingKey({ keyCode: 13 }, endedAt, endedAt + IME_COMPOSITION_END_GRACE_MS - 1)).toBe(true);
	});

	it("候选上屏并超过宽限期后，普通 Enter 恢复为正常发送按键", () => {
		const endedAt = 10_000;
		expect(isImeComposingKey({ keyCode: 13 }, endedAt, endedAt + IME_COMPOSITION_END_GRACE_MS)).toBe(false);
		expect(isImeComposingKey({ isComposing: false, keyCode: 13 })).toBe(false);
	});
});

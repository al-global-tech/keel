import { describe, expect, it } from "vitest";
import { fmtMs } from "./gen-dom.mjs";

describe("fmtMs", () => {
	it("carries rounded seconds into minutes", () => {
		expect(fmtMs(119499)).toBe("1m59s");
		expect(fmtMs(119500)).toBe("2m00s");
		expect(fmtMs(119600)).toBe("2m00s");
		expect(fmtMs(119960)).toBe("2m00s");
		expect(fmtMs(120000)).toBe("2m00s");
		expect(fmtMs(659800)).toBe("11m00s");
		expect(fmtMs(3599499)).toBe("59m59s");
		expect(fmtMs(3599500)).toBe("60m00s");
		expect(fmtMs(86399500)).toBe("1440m00s");
	});

	it("preserves other formats", () => {
		expect(fmtMs(-1)).toBe("-");
		expect(fmtMs(Number.NaN)).toBe("-");
		expect(fmtMs(Number.POSITIVE_INFINITY)).toBe("-");
		expect(fmtMs(0)).toBe("0.0s");
		expect(fmtMs(1250)).toBe("1.3s");
		expect(fmtMs(59940)).toBe("59.9s");
		expect(fmtMs(60000)).toBe("1m00s");
		expect(fmtMs(65000)).toBe("1m05s");
		expect(fmtMs(125000)).toBe("2m05s");
		expect(fmtMs(3601000)).toBe("60m01s");
	});
});

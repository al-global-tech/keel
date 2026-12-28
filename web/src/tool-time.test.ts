import { describe, expect, it } from "vitest";
import { formatDuration } from "./tool-time";

describe("formatDuration", () => {
	it("carries rounded seconds into minutes", () => {
		expect(formatDuration(119499)).toBe("1m 59s");
		expect(formatDuration(119500)).toBe("2m 00s");
		expect(formatDuration(119600)).toBe("2m 00s");
		expect(formatDuration(119960)).toBe("2m 00s");
		expect(formatDuration(120000)).toBe("2m 00s");
		expect(formatDuration(659800)).toBe("11m 00s");
		expect(formatDuration(3599499)).toBe("59m 59s");
		expect(formatDuration(3599500)).toBe("60m 00s");
		expect(formatDuration(86399500)).toBe("1440m 00s");
	});

	it("preserves other formats", () => {
		expect(formatDuration()).toBe("");
		expect(formatDuration(-1)).toBe("");
		expect(formatDuration(Number.NaN)).toBe("");
		expect(formatDuration(Number.POSITIVE_INFINITY)).toBe("");
		expect(formatDuration(0)).toBe("0ms");
		expect(formatDuration(999)).toBe("999ms");
		expect(formatDuration(1250)).toBe("1.3s");
		expect(formatDuration(59940)).toBe("59.9s");
		expect(formatDuration(60000)).toBe("1m 00s");
		expect(formatDuration(65000)).toBe("1m 05s");
		expect(formatDuration(125000)).toBe("2m 05s");
		expect(formatDuration(3601000)).toBe("60m 01s");
	});
});

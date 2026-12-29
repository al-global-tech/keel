import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "..", "..");
const MODULE = join(ROOT, "server", "universal", "universal-session.ts");

const BASELINE = 2699;

function physicalLines(text: string): number {
	const lines = text.split(/\r?\n/);
	return text.endsWith("\n") ? lines.length - 1 : lines.length;
}

describe("universal-session.ts 行数棘轮", () => {
	it("不超过基线（行数只降不升）", () => {
		const lines = physicalLines(readFileSync(MODULE, "utf8"));
		expect(lines, `当前 ${lines} 行，基线 ${BASELINE} 行：拆分后请把基线继续下调，禁止上调`).toBeLessThanOrEqual(
			BASELINE,
		);
	});
});

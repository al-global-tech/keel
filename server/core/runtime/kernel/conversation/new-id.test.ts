import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { newConversationId } from "./new-id.js";

describe("newConversationId", () => {
	it("新会话身份是 UUID（不再是进程内句柄 c-N）", () => {
		const id = newConversationId();
		expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
		expect(id.startsWith("c-")).toBe(false);
	});

	it("每次生成的 id 都不同", () => {
		const ids = new Set(Array.from({ length: 50 }, () => newConversationId()));
		expect(ids.size).toBe(50);
	});

	it("新会话 id 的生成点不再用 c-N（守卫：进程内句柄不能当身份）", () => {
		const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
		for (const file of ["app/client-runtime.ts", "domains/history/open.ts", "domains/native-cli/handlers.ts"]) {
			const src = readFileSync(join(root, file), "utf8");
			expect(src, file).not.toMatch(/`c-\$\{[^}]*nextSeq\(\)\}/);
		}
	});
});

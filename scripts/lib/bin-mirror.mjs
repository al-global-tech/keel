import { join } from "node:path";
import { fileURLToPath } from "node:url";
import prettier from "prettier";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const BIN_LIB_DIR = join(REPO_ROOT, "bin/lib");

function headerFor(spec) {
	return [
		"// AUTO-GENERATED FILE — 不要手改。",
		`// 来源：${spec.source}（npm run build:server 编译产物整份搬运）`,
		"// 重新生成：npm run gen:bin-mirrors（npm run build:server 末尾也会跑）",
		`// 守卫：${spec.guard} 与 ${spec.distPath} 逐字节比对，漂移即红。`,
		"",
	].join("\n");
}

export async function renderBinMirror(distSource, spec) {
	const body = String(distSource ?? "").replace(/\r\n/g, "\n");
	if (!body.trim()) throw new Error(`renderBinMirror: 空的编译产物（${spec.distPath}）`);
	const raw = `${headerFor(spec)}${body.startsWith("\n") ? body.slice(1) : body}`;
	const config = (await prettier.resolveConfig(join(REPO_ROOT, spec.targetPath))) ?? {};
	return await prettier.format(raw, { ...config, filepath: join(REPO_ROOT, spec.targetPath) });
}

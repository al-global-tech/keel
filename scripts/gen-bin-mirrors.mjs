#!/usr/bin/env node

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MIRRORS } from "./lib/bin-mirrors.mjs";
import { renderBinMirror } from "./lib/bin-mirror.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

let failed = 0;
for (const spec of MIRRORS) {
	const distEntry = join(root, spec.distPath);
	if (!existsSync(distEntry)) {
		console.error(`[gen-bin-mirrors] 缺少 ${spec.distPath}：先跑 npm run build:server`);
		failed++;
		continue;
	}
	const target = join(root, spec.targetPath);
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, await renderBinMirror(readFileSync(distEntry, "utf8"), spec));
	console.log(`[gen-bin-mirrors] ${spec.targetPath} ← ${spec.distPath}`);
}
if (failed > 0) process.exit(1);

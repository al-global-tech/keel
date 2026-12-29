#!/usr/bin/env node

import { sweepTestResidue } from "../tests/lib/process-cleanup.mjs";

const kill = process.argv.includes("--kill");
const { found, killed } = sweepTestResidue({ dryRun: !kill });

if (found.length === 0) {
	console.log("✓ 没有测试残留进程");
	process.exit(0);
}

console.log(`${kill ? "清理" : "发现"} ${found.length} 个测试残留进程：`);
for (const item of found) {
	const mark = kill ? (killed.includes(item.pid) ? "✓ killed" : "✗ 失败") : "· dry-run";
	console.log(`  ${mark} pid=${item.pid}  ${item.commandLine.slice(0, 150)}`);
}
if (!kill) console.log("\n加 --kill 才会真的杀（杀的是进程树）。");
process.exit(kill && killed.length !== found.length ? 1 : 0);

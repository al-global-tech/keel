import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).version;
const argv = process.argv.slice(2);
const tagArg = argv.find((a) => !a.startsWith("--"));
const tag = tagArg ?? `v${version}`;
const skipNpm = argv.includes("--skip-npm");

const DESKTOP_REQUIRED = [
	{ key: "Windows 安装包", test: (n) => n.endsWith("setup.exe") },
	{ key: "macOS 安装包", test: (n) => n.endsWith(".dmg") || n.endsWith("-mac.zip") },
	{ key: "Linux 安装包", test: (n) => n.endsWith(".AppImage") },
];

const DESKTOP_COMPAT_FEEDS = ["latest.yml", "latest-mac.yml", "latest-linux.yml"];
const DESKTOP_REUSED_META = "desktop-reused.json";

const COMMON_REQUIRED = [
	{ key: "浏览器扩展", test: (n) => /^page-picker-extension.*\.zip$/.test(n) },
	{ key: "手机 APK", test: (n) => n.endsWith(".apk") },
	{ key: "校验和", test: (n) => /^SHA256SUMS\.txt$/.test(n) },
];

function gh(args) {
	const result = spawnSync("gh", args, { cwd: repoRoot, encoding: "utf8" });
	if (result.status !== 0) {
		console.error(`✗ gh ${args.join(" ")} 失败：${(result.stderr || result.stdout || "").trim()}`);
		process.exit(1);
	}
	return result.stdout;
}

console.log(`==> 检查 ${tag} 的 Release 资产`);

if (!skipNpm) {
	const npmCheck = spawnSync(process.execPath, [join(repoRoot, "scripts", "check-npm-version.mjs"), "--tag", tag], {
		cwd: repoRoot,
		stdio: "inherit",
	});
	if (npmCheck.status !== 0) process.exit(npmCheck.status ?? 1);
}

let assets = gh(["release", "view", tag, "--json", "assets", "--jq", ".assets[].name"])
	.split("\n")
	.map((line) => line.trim().replace(/^"|"$/g, ""))
	.filter(Boolean);

if (assets.length === 0) {
	console.error(`✗ ${tag} 没有 Release，或者 Release 里没有任何资产（tag 推了吗？）`);
	process.exit(1);
}

const tagVersion = tag.replace(/^v/, "");
const missing = [];

if (assets.includes(DESKTOP_REUSED_META)) {
	const rawReused = gh(["release", "download", tag, "--pattern", DESKTOP_REUSED_META, "--output", "-"]);
	let reusedFromTag = "";
	try {
		reusedFromTag = JSON.parse(rawReused).reusedFromTag ?? "";
	} catch {
		missing.push(`${DESKTOP_REUSED_META} 解析失败`);
	}
	const missingFeeds = DESKTOP_COMPAT_FEEDS.filter((name) => !assets.includes(name));
	if (missingFeeds.length > 0) {
		missing.push(`桌面兼容更新清单（缺 ${missingFeeds.join(", ")}）`);
	}
	if (!reusedFromTag) {
		missing.push(`${DESKTOP_REUSED_META} 缺少 reusedFromTag`);
	} else {
		const baseAssets = gh(["release", "view", reusedFromTag, "--json", "assets", "--jq", ".assets[].name"])
			.split("\n")
			.map((line) => line.trim().replace(/^"|"$/g, ""))
			.filter(Boolean);
		const missingInBase = DESKTOP_REQUIRED.filter((g) => !baseAssets.some((n) => g.test(n))).map((g) => g.key);
		if (missingInBase.length > 0) {
			missing.push(`复用基线 ${reusedFromTag} 缺少：${missingInBase.join("、")}`);
		} else {
			console.log(`✓ 桌面壳未变更   复用 ${reusedFromTag}（已附兼容清单 ${DESKTOP_COMPAT_FEEDS.join(", ")}）`);
		}
	}
} else {
	for (const group of DESKTOP_REQUIRED) {
		const hits = assets.filter((name) => group.test(name));
		if (hits.length === 0) {
			missing.push(group.key);
			continue;
		}
		console.log(`✓ ${group.key.padEnd(12)} ${hits.join(", ")}`);
	}
}

for (const group of COMMON_REQUIRED) {
	const hits = assets.filter((name) => group.test(name));
	if (hits.length === 0) {
		missing.push(group.key);
		continue;
	}
	console.log(`✓ ${group.key.padEnd(12)} ${hits.join(", ")}`);
}

const apks = assets.filter((name) => name.endsWith(".apk"));
const apkForTag = apks.filter((name) => name.includes(`-${tagVersion}-`));
if (apks.length > 0 && apkForTag.length === 0) {
	missing.push(`手机 APK 版本不符（有 ${apks.join(", ")}，没有含 ${tagVersion} 的）`);
}

if (missing.length > 0) {
	console.error(`\n✗ ${tag} 还缺：${missing.join("、")}`);
	if (missing.some((m) => m.includes("APK"))) {
		console.error("  补手机包：npm run release:local -- " + tag + " --skip-desktop --reuse-runtime");
		console.error("  （服务端代码有改动就去掉 --reuse-runtime 重建运行时；详见 docs/archive/release.md 8.6）");
	}
	process.exit(1);
}

console.log(`\n✓ ${tag} 资产齐全（${assets.length} 个）`);

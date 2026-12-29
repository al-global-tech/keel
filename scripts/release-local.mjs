import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const IS_WIN = process.platform === "win32";
const args = process.argv.slice(2);

const tagArg = args.find((a) => !a.startsWith("--"));
const flags = new Set(args.filter((a) => a.startsWith("--")));
const skipMobile = flags.has("--skip-mobile");
const skipDesktop = flags.has("--skip-desktop");
const noUpload = flags.has("--no-upload");
const withPortable = flags.has("--portable");

function readRuntimeManifest() {
	for (const path of [
		join(repoRoot, "mobile/local-engine/runtime/out/arm64/runtime.json"),
		join(repoRoot, "mobile/native/local-engine/android/src/main/assets/localengine/runtime.json"),
	]) {
		if (!existsSync(path)) continue;
		try {
			const json = JSON.parse(readFileSync(path, "utf8"));
			if (typeof json?.version === "string" && json.version.trim()) {
				return { revision: json.version, piWebUi: String(json.piWebUi ?? "(未知)") };
			}
		} catch {}
	}
	return fail(
		"--reuse-runtime 找不到可用的运行时（mobile/local-engine/runtime/out/arm64/runtime.json）。先跑一次 npm run apk:all:runtime。",
	);
}

function fail(message) {
	console.error(`\n✗ ${message}`);
	process.exit(1);
}

function step(title) {
	console.log(`\n==> ${title}`);
}

function run(command, commandArgs, options = {}) {
	return new Promise((done, reject) => {
		const child = spawn(command, commandArgs, {
			cwd: options.cwd ?? repoRoot,
			stdio: "inherit",
			shell: options.shell ?? IS_WIN,
			env: { ...process.env, ...options.env },
		});
		child.on("error", reject);
		child.on("exit", (code, signal) => {
			if (code === 0) done();
			else reject(new Error(`${command} ${commandArgs.join(" ")} 失败（code=${code} signal=${signal}）`));
		});
	});
}

function capture(command, commandArgs, cwd = repoRoot) {
	return new Promise((done, reject) => {
		const child = spawn(command, commandArgs, { cwd, shell: IS_WIN });
		let out = "";
		child.stdout?.on("data", (chunk) => (out += chunk));
		child.stderr?.on("data", (chunk) => (out += chunk));
		child.on("error", reject);
		child.on("exit", (code) => (code === 0 ? done(out.trim()) : reject(new Error(`${command} 失败：${out.trim()}`))));
	});
}

const version = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).version;

let tag = tagArg;
if (!tag) {
	try {
		tag = await capture("git", ["describe", "--tags", "--exact-match", "HEAD"]);
	} catch {
		fail("没给版本 tag，HEAD 也不在 tag 上。用法：npm run release:local -- vX.Y.Z");
	}
}
if (!/^v\d+\.\d+\.\d+$/.test(tag)) fail(`tag 必须形如 vX.Y.Z，收到：${tag}`);
if (tag.slice(1) !== version) {
	fail(`tag ${tag} 与 package.json 版本 ${version} 不一致：先改版本号（package.json + package-lock.json）再发。`);
}
const [major, minor, patch] = version.split(".").map(Number);
const versionCode = major * 10000 + minor * 100 + patch;

step(`发版 ${tag}（桌面${skipDesktop ? "：跳过" : ""}${skipMobile ? "，手机：跳过" : " + 手机 arm64"}）`);

step("构建 web + server");
await run("npm", ["run", "build"]);

const assets = [];

if (!skipDesktop) {
	step("构建桌面外壳并打包");
	await run("npm", ["run", "build:desktop"]);
	if (IS_WIN) {

		await run("npx", [
			"electron-builder",
			"-c",
			"desktop/electron-builder.yml",
			"--win",
			"--dir",
			"--publish",
			"never",
		]);

		const zipName = `keel-${version}-win-x64-portable.zip`;
		await run("tar", ["-a", "-c", "-f", `release/${zipName}`, "-C", "release/win-unpacked", "."]);
		console.log(`  → release/${zipName}`);
	} else {
		const target = process.platform === "darwin" ? ["--mac"] : ["--linux", "AppImage"];
		await run("npx", ["electron-builder", "-c", "desktop/electron-builder.yml", ...target, "--publish", "never"]);
	}
	if (withPortable) {
		step("打包便携版（内置内核/Git/Node，较慢）");
		await run("node", ["scripts/make-portable.mjs", "--zip", "--with-git", "--with-node"]);
	}
	const releaseDir = join(repoRoot, "release");
	if (existsSync(releaseDir)) {
		for (const name of readdirSync(releaseDir)) {

			const mine =
				name.includes(`-${version}-`) || name.includes(`-${version}.`) || /^latest(-mac|-linux)?\.yml$/.test(name);
			if (!mine) continue;
			if (IS_WIN && name.endsWith("setup.exe")) continue;
			if (/\.(exe|dmg|AppImage|zip|blockmap)$/.test(name) || /^latest(-mac|-linux)?\.yml$/.test(name)) {
				assets.push(join(releaseDir, name));
			}
		}
	}
}

if (!skipMobile) {

	const reuseRuntime = flags.has("--reuse-runtime");
	const runtimeManifest = reuseRuntime ? readRuntimeManifest() : undefined;
	if (runtimeManifest && runtimeManifest.piWebUi !== version && !flags.has("--allow-stale-engine")) {

		fail(
			`复用的运行时装的是 pi-web-ui@${runtimeManifest.piWebUi}，本版是 ${version}——` +
				`手机上会跑旧服务端代码。去掉 --reuse-runtime 重建运行时（15–25 分钟）；` +
				`若确定本版只改了外壳/插件、服务端未变，加 --allow-stale-engine。`,
		);
	}
	const mobileRevision = runtimeManifest?.revision ?? version;
	step(
		reuseRuntime
			? `复用现有运行时（${mobileRevision}）打 arm64 APK`
			: "构建 arm64 运行时并打 APK（qemu 构建约 15–25 分钟）",
	);
	const mobileArgs = ["mobile/scripts/package-all.mjs", "--abis", "arm64"];
	if (!reuseRuntime) mobileArgs.push("--with-runtime");
	await run("node", mobileArgs, {
		env: {
			RUNTIME_REVISION: mobileRevision,
			PI_MOBILE_VERSION: version,
			PI_MOBILE_VERSION_CODE: String(versionCode),
		},
	});

	const apkName = `pi-web-ui-mobile-arm64-${mobileRevision}-debug.apk`;
	if (!existsSync(join(repoRoot, apkName))) fail(`没有找到刚打出的 ${apkName}（看上面的 package-all 输出）`);
	assets.push(join(repoRoot, apkName));
}

if (assets.length === 0) fail("没有产出任何可发布的文件。");

const sums = assets
	.map((path) => `${createHash("sha256").update(readFileSync(path)).digest("hex")}  ${path.split(/[\\/]/).pop()}`)
	.join("\n");
const sumsPath = join(repoRoot, "SHA256SUMS.txt");
writeFileSync(sumsPath, sums + "\n");
assets.push(sumsPath);

console.log("\n===== 产物 =====");
for (const path of assets) {
	const mb = (statSync(path).size / 1024 / 1024).toFixed(0);
	console.log(`✓ ${String(mb).padStart(4)} MB  ${path.slice(repoRoot.length + 1)}`);
}

if (noUpload) {
	console.log("\n（--no-upload：没有上传到 GitHub Release）");
	process.exit(0);
}

step(`挂到 GitHub Release ${tag}`);
try {
	await capture("gh", ["release", "view", tag]);
} catch {
	console.log("  Release 还不存在，先创建一个（说明后续可由 release-notes 覆盖）");
	await run("gh", ["release", "create", tag, "--title", tag, "--generate-notes"]);
}
await run("gh", ["release", "upload", tag, ...assets, "--clobber"]);
console.log(
	`\n✓ 已上传：${await capture("gh", ["release", "view", tag, "--json", "assets", "--jq", ".assets[].name"])}`,
);

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateNpmVersion } from "./lib/npm-version.mjs";

const REGISTRY = "https://registry.npmjs.org";

function parseArgs(argv) {
	const out = { tag: undefined, quiet: false };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--quiet") out.quiet = true;
		else if (a === "--tag") out.tag = argv[++i];
		else if (a.startsWith("--tag=")) out.tag = a.slice(6);
	}
	return out;
}

async function fetchRegistryDoc(name) {
	const url = `${REGISTRY}/${name.startsWith("@") ? name.replace("/", "%2F") : encodeURIComponent(name)}`;
	const response = await fetch(url, { headers: { "cache-control": "no-cache" } });
	if (response.status === 404) return { doc: null, networkError: null };
	if (!response.ok) return { doc: null, networkError: `registry 返回 HTTP ${response.status}` };
	return { doc: await response.json(), networkError: null };
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = parseArgs(process.argv.slice(2));
const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
const version = args.tag ? String(args.tag).replace(/^v/, "") : pkg.version;

if (!args.quiet) console.log(`==> 校验 ${pkg.name}@${version} 是否已发布到 npm`);

let fetched;
try {
	fetched = await fetchRegistryDoc(pkg.name);
} catch (error) {
	console.error(`✗ 访问 registry 失败：${error instanceof Error ? error.message : String(error)}`);
	console.error("  （网络问题不代表发版失败；稍后重跑或手动 npm view 确认）");
	process.exit(1);
}
if (fetched.networkError) {
	console.error(`✗ ${fetched.networkError}（不代表发版失败；稍后重跑或手动 npm view 确认）`);
	process.exit(1);
}

const result = evaluateNpmVersion({ name: pkg.name, version, doc: fetched.doc });
if (result.ok) {
	if (!args.quiet) console.log(`✓ npm 已是最新（${pkg.name}@${version}，latest = ${result.latest}）`);
	process.exit(0);
}

console.error("✗ npm 上缺少当前版本：");
for (const problem of result.problems) console.error(`  · ${problem}`);
console.error("\n  刚发完的话：granular token 的发布会被 registry 降级成 staged，");
console.error("  十几分钟内这里都 404（0.127.1 实测 ~23 分钟落库）——不是发失败，别重试（409）。");
console.error("  要立刻可见就去 https://packages.npmjs.com 批准这次 staged（或给 OTP 重发）：");
console.error("    NPM_OTP=<验证码> npm run release:npm");
console.error("  细节见 docs/archive/release.md 第 8 步与「staged 发布」那条。");
process.exit(1);

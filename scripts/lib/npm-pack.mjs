import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { npmCall, runCollect } from "./npm-cli.mjs";
import { checkWorkspaceRuntimeDeps } from "./npm-manifest.mjs";
import { normalizeNpmTarball, inspectNpmTarball } from "./npm-tarball.mjs";

const REQUIRED_BUILD_OUTPUTS = ["dist/server/index.js", "dist/server/resolve-global-sdk.js", "web/dist/index.html"];

export class PackageError extends Error {}

function assertWorkspaceRuntimeDeps(root) {
	const { missing } = checkWorkspaceRuntimeDeps(root);
	if (missing.length) {
		throw new PackageError(
			`根 package.json 缺 keel-engine 的运行时依赖声明：${missing.join("、")}（见 keel-engine/package.json）`,
		);
	}
}

function assertBuildOutputs(root) {
	const missing = REQUIRED_BUILD_OUTPUTS.filter((entry) => !existsSync(join(root, entry)));
	if (missing.length) throw new PackageError(`缺少构建产物：${missing.join("、")}（先跑 npm run build:release）`);
}

function extractPackInfo(parsed) {
	if (Array.isArray(parsed)) return parsed.find((item) => item?.filename);
	if (parsed && typeof parsed === "object") {
		if (parsed.filename) return parsed;
		return Object.values(parsed).find((item) => item && typeof item === "object" && item.filename);
	}
	return undefined;
}

function parsePackOutput(text) {
	for (const [open, close] of [
		["{", "}"],
		["[", "]"],
	]) {
		const end = text.lastIndexOf(close);
		if (end === -1) continue;
		for (let start = text.lastIndexOf(open, end); start !== -1; start = text.lastIndexOf(open, start - 1)) {
			try {
				const info = extractPackInfo(JSON.parse(text.slice(start, end + 1)));
				if (info?.filename) return info;
			} catch {

			}
		}
	}
	throw new PackageError(`看不懂 npm pack 的输出：\n${text.trim()}`);
}

function writeAtomic(file, buffer) {
	const temporary = `${file}.tmp`;
	writeFileSync(temporary, buffer);
	renameSync(temporary, file);
}

export async function packAndNormalize({ root, destination }) {
	assertWorkspaceRuntimeDeps(root);
	assertBuildOutputs(root);
	if (destination) mkdirSync(destination, { recursive: true });
	const argv = ["pack", "--json"];
	if (destination) argv.push("--pack-destination", destination);
	const result = await runCollect(npmCall(argv, { cwd: root }), { echo: false });
	if (result.code !== 0) throw new PackageError(`npm pack 失败：\n${result.out.trim()}`);

	const info = parsePackOutput(result.out);
	const file = resolve(destination ?? root, info.filename);
	const original = readFileSync(file);
	const { buffer, changes } = normalizeNpmTarball(original);
	if (changes.length) writeAtomic(file, buffer);
	return { file, filename: info.filename, size: statSync(file).size, changes, inspection: inspectNpmTarball(buffer) };
}

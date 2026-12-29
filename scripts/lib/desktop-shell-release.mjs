import yaml from "js-yaml";

export const DESKTOP_CHANNEL_TAG = "desktop-latest";
export const DESKTOP_CHANNEL_META = "desktop-release.json";
export const DESKTOP_REUSED_META = "desktop-reused.json";
export const DEFAULT_DESKTOP_REPO = "xing-shuyin/keel";

export const SHELL_TOOLING_FILES = new Set([
	"web/public/icons/icon-1024.png",
	"scripts/build-browser.mjs",
	"scripts/mac-after-sign.mjs",
	"scripts/gen-shell-deps.mjs",
	"scripts/refresh-win-release-metadata.mjs",
]);

export const SHELL_RUNTIME_DEV_DEPS = ["electron", "electron-builder"];

export function parseShellInputsFromBuilderYml(ymlText) {
	const serverFiles = new Set();
	const packageFiles = new Set();
	const npmPackages = new Set();

	for (const match of ymlText.matchAll(/^\s*-\s*(dist\/(server|packages)\/[\w./-]+\.js)\s*$/gm)) {
		const built = match[1];
		if (!built) continue;
		if (built.startsWith("dist/server/")) {
			serverFiles.add(built.replace(/^dist\/server\//, "server/").replace(/\.js$/, ".ts"));
		} else if (built.startsWith("dist/packages/")) {
			packageFiles.add(built.replace(/^dist\//, "").replace(/\.js$/, ".ts"));
		}
	}

	const begin = ymlText.indexOf("# >>> shell-deps");
	const end = begin >= 0 ? ymlText.indexOf("# <<< shell-deps", begin) : -1;
	const depsBlock = begin >= 0 && end > begin ? ymlText.slice(begin, end) : ymlText;
	for (const match of depsBlock.matchAll(/^\s*-\s*node_modules\/([^\s*]+)\/\*\*\s*$/gm)) {
		if (match[1]) npmPackages.add(match[1]);
	}

	return { serverFiles, packageFiles, npmPackages };
}

export function extractProtocolMinShell(content) {
	if (typeof content !== "string") return undefined;
	const match = content.match(/export const DESKTOP_KERNEL_MIN_SHELL[^=]*=\s*(null|\d+)\s*;/);
	if (!match) return undefined;
	return match[1] === "null" ? null : Number(match[1]);
}

function readPackageVersion(pkgJson, lockJson, name) {
	const fromLock = lockJson?.packages?.[`node_modules/${name}`]?.version;
	if (typeof fromLock === "string" && fromLock) return fromLock;
	for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
		const spec = pkgJson?.[field]?.[name];
		if (typeof spec === "string" && spec) return spec;
	}
	return null;
}

export function diffShellNpmDeps({ basePkg, headPkg, baseLock, headLock, shellNpmPackages }) {
	const watched = new Set([...SHELL_RUNTIME_DEV_DEPS, ...(shellNpmPackages ?? [])]);
	const diffs = [];
	for (const pkg of [...watched].sort()) {
		const from = readPackageVersion(basePkg, baseLock, pkg);
		const to = readPackageVersion(headPkg, headLock, pkg);
		if (from !== to) {
			diffs.push({ pkg, from, to });
		}
	}
	return diffs;
}

export function detectDesktopShellChanges(input) {
	const { serverFiles, packageFiles, npmPackages } = parseShellInputsFromBuilderYml(input.builderYml);
	const reasons = [];
	let manifestTouched = false;

	for (const rawFile of input.changedFiles) {
		const file = rawFile.replace(/\\/g, "/").replace(/^\.\//, "");
		if (!file) continue;

		if (file === "package.json" || file === "package-lock.json") {
			manifestTouched = true;
			continue;
		}

		if (file === "desktop/protocol-expectation.ts") {

			const baseMin = extractProtocolMinShell(input.baseProtocolExpectation);
			const headMin = extractProtocolMinShell(input.headProtocolExpectation);
			if (baseMin === undefined || headMin === undefined || baseMin !== headMin) {
				reasons.push({
					file,
					category: "desktop",
					detail: `DESKTOP_KERNEL_MIN_SHELL: ${String(baseMin)} -> ${String(headMin)}`,
				});
			}
			continue;
		}

		if (file.startsWith("desktop/")) {
			if (file.endsWith(".md")) continue;
			reasons.push({ file, category: "desktop" });
			continue;
		}

		if (file.startsWith("browser/")) {
			if (file.endsWith(".md")) continue;
			reasons.push({ file, category: "browser" });
			continue;
		}

		if (file.startsWith("shared/")) {
			if (file.endsWith(".md")) continue;
			reasons.push({ file, category: "shared" });
			continue;
		}

		if (serverFiles.has(file) || packageFiles.has(file)) {
			reasons.push({ file, category: "shell-closure" });
			continue;
		}

		if (SHELL_TOOLING_FILES.has(file)) {
			reasons.push({ file, category: "shell-tooling" });
		}
	}

	if (manifestTouched) {
		if (!input.basePkg || !input.headPkg) {
			reasons.push({
				file: "package.json",
				category: "shell-dep",
				detail: "无法读取对比版本的 package.json，按保守策略触发壳构建",
			});
		} else {
			const depDiffs = diffShellNpmDeps({
				basePkg: input.basePkg,
				headPkg: input.headPkg,
				baseLock: input.baseLock ?? null,
				headLock: input.headLock ?? null,
				shellNpmPackages: npmPackages,
			});
			for (const diff of depDiffs) {
				reasons.push({
					file: "package-lock.json",
					category: "shell-dep",
					detail: `${diff.pkg}: ${diff.from ?? "(none)"} -> ${diff.to ?? "(removed)"}`,
				});
			}
		}
	}

	return {
		changed: reasons.length > 0,
		reasons,
	};
}

export function extractAssetFilename(rawUrl) {
	const trimmed = String(rawUrl ?? "").trim();
	if (!trimmed) return "";
	const withoutQuery = trimmed.split(/[?#]/, 1)[0] ?? trimmed;
	const parts = withoutQuery.split("/").filter(Boolean);
	return parts[parts.length - 1] ?? trimmed;
}

export function rewriteFeedYmlUrls(ymlText, { mode, tag, repo = DEFAULT_DESKTOP_REPO, releaseNotes = undefined }) {
	const parsed = yaml.load(ymlText);
	if (!parsed || typeof parsed !== "object") {
		throw new Error("无效的 latest*.yml 内容");
	}
	const cleanTag = String(tag ?? "").trim();
	if (!cleanTag) throw new Error("rewriteFeedYmlUrls 缺少 tag");

	const transform = (rawUrl) => {
		const filename = extractAssetFilename(rawUrl);
		if (!filename) return rawUrl;
		if (mode === "absolute") {
			return `https://github.com/${repo}/releases/download/${cleanTag}/${filename}`;
		}
		if (mode === "relative-parent") {
			return `../${cleanTag}/${filename}`;
		}
		throw new Error(`未知改写模式：${mode}`);
	};

	const next = { ...parsed };
	if (Array.isArray(parsed.files)) {
		next.files = parsed.files.map((entry) => {
			if (!entry || typeof entry !== "object") return entry;
			return {
				...entry,
				...(typeof entry.url === "string" ? { url: transform(entry.url) } : {}),
			};
		});
	}
	if (typeof parsed.path === "string" && parsed.path.trim()) {
		next.path = transform(parsed.path);
	}
	if (typeof releaseNotes === "string" && releaseNotes.trim()) {
		next.releaseNotes = releaseNotes.trim();
	}

	return yaml.dump(next, { lineWidth: -1, noRefs: true });
}

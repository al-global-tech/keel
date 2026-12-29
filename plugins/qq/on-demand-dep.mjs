import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export async function importOnDemand(host, name, spec = name) {
	if (!(await host?.ensureDeps?.([spec]))) return null;
	const dir = String(host?.dir ?? "").trim() || process.cwd();
	let entry = "";
	try {
		entry = createRequire(join(dir, "index.mjs")).resolve(name);
	} catch {

		entry = entryFromPackageJson(join(dir, "node_modules", ...String(name).split("/")));
	}
	if (!entry) throw new Error(`依赖 ${name} 已安装但找不到入口文件，请重新安装插件依赖`);
	return import(pathToFileURL(entry).href);
}

export function entryFromPackageJson(pkgDir) {
	let pkg;
	try {
		pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
	} catch {
		return "";
	}
	const candidates = [];
	const push = (value) => {
		if (typeof value === "string") candidates.push(value);
		else if (value && typeof value === "object" && !Array.isArray(value)) {
			for (const key of ["node", "import", "default", "require"]) push(value[key]);
		}
	};
	const exp = pkg?.exports;
	push(exp && typeof exp === "object" && !Array.isArray(exp) && "." in exp ? exp["."] : exp);
	push(pkg?.main);
	candidates.push("index.js");
	for (const rel of candidates) {
		if (!rel) continue;
		const abs = join(pkgDir, rel);
		if (existsSync(abs)) return abs;
	}
	return "";
}

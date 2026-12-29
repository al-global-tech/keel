import { posix, win32 } from "node:path";

export type PathPlatform = "win32" | "posix";

export interface PathBoundaryEnv {

	readonly cwd: string;
	readonly platform: PathPlatform;

	readonly realpath: (path: string) => string | null;
}

interface PathImpl {
	readonly sep: string;
	readonly isAbsolute: (p: string) => boolean;
	readonly parse: typeof posix.parse;
	readonly dirname: (p: string) => string;
}

const implOf = (platform: PathPlatform): PathImpl =>
	platform === "win32"
		? { sep: "\\", isAbsolute: win32.isAbsolute, parse: win32.parse, dirname: win32.dirname }
		: { sep: "/", isAbsolute: posix.isAbsolute, parse: posix.parse, dirname: posix.dirname };

export function absoluteWithoutCollapse(raw: string, base: string, platform: PathPlatform = "posix"): string {
	const impl = implOf(platform);
	const value = toPlatformSeparators(String(raw ?? ""), platform);
	const baseValue = toPlatformSeparators(base, platform);
	if (value === "") return baseValue;
	if (impl.isAbsolute(value)) return value;
	const trimmedBase = baseValue.length > 1 && baseValue.endsWith(impl.sep) ? baseValue.slice(0, -1) : baseValue;
	return trimmedBase.endsWith(impl.sep) ? `${trimmedBase}${value}` : `${trimmedBase}${impl.sep}${value}`;
}

export function toPlatformSeparators(p: string, platform: PathPlatform): string {
	return platform === "win32" ? p.replace(/\//g, "\\") : p;
}

function joinChild(parent: string, name: string, platform: PathPlatform): string {
	const sep = implOf(platform).sep;
	return new RegExp(`[\\\\/]$`).test(parent) ? `${parent}${name}` : `${parent}${sep}${name}`;
}

export function realPathOrNearest(raw: string, env: PathBoundaryEnv): string {
	const impl = implOf(env.platform);
	const abs = absoluteWithoutCollapse(String(raw ?? ""), env.cwd, env.platform);
	const parsed = impl.parse(abs);
	const root = parsed.root || `${impl.parse(env.cwd).root}`;

	if (!abs.startsWith(root)) return abs;
	let current = root;
	let resolvable = true;
	for (const segment of abs.slice(root.length).split(/[\\/]+/)) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") {
			current = impl.dirname(current);
			continue;
		}
		const next = joinChild(current, segment, env.platform);
		if (resolvable) {
			const real = env.realpath(next);
			if (real !== null) {
				current = real;
				continue;
			}
			resolvable = false;
		}
		current = next;
	}
	return current;
}

export function comparablePath(p: string, platform: PathPlatform): string {
	const slashed = p.replace(/[\\/]+/g, "/");
	const trimmed = slashed.length > 1 ? slashed.replace(/\/+$/, "") : slashed;
	return platform === "win32" ? trimmed.toLowerCase() : trimmed;
}

export function isInsideRoots(target: string, roots: readonly string[], base: string, env: PathBoundaryEnv): boolean {
	const targetKey = comparablePath(
		realPathOrNearest(absoluteWithoutCollapse(String(target ?? ""), base, env.platform), env),
		env.platform,
	);
	for (const root of roots) {
		if (typeof root !== "string" || root.trim() === "") continue;
		const rootKey = comparablePath(
			realPathOrNearest(absoluteWithoutCollapse(root, base, env.platform), env),
			env.platform,
		);
		if (rootKey === "") continue;
		if (targetKey === rootKey) return true;
		if (targetKey.startsWith(rootKey.endsWith("/") ? rootKey : `${rootKey}/`)) return true;
	}
	return false;
}

export function assertInsideRoots(
	target: string,
	roots: readonly string[],
	label: string | undefined,
	env: PathBoundaryEnv,
): void {
	if (isInsideRoots(target, roots, env.cwd, env)) return;
	throw new Error(`路径越界（真实路径不在授权根内${label ? `：${label}` : ""}）：${target}`);
}

export function isInsideRootsLexical(target: string, roots: readonly string[], base = "/"): boolean {
	const normalize = (raw: string): string => {
		const cleaned = String(raw ?? "")
			.replace(/\\/g, "/")
			.trim();
		const rootBase = posix.normalize(String(base ?? "/").replace(/\\/g, "/") || "/").replace(/\/+$/, "") || "/";
		const abs =
			cleaned === "" || cleaned === "."
				? rootBase
				: cleaned.startsWith("/")
					? posix.normalize(cleaned)
					: posix.resolve(rootBase, cleaned);
		return abs.length > 1 ? abs.replace(/\/+$/, "") : abs;
	};
	const targetKey = normalize(target);
	for (const root of roots) {
		if (typeof root !== "string" || root.trim() === "") continue;
		const rootKey = normalize(root);
		if (targetKey === rootKey) return true;
		if (targetKey.startsWith(rootKey.endsWith("/") ? rootKey : `${rootKey}/`)) return true;
	}
	return false;
}

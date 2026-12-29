import { cpSync, lstatSync, readdirSync, rmSync, rmdirSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

export const SKIP_VCS_AND_DEPS: readonly string[] = [".git", "node_modules"];

export function toPosixPath(rel: string): string {
	return sep === "/" ? rel : rel.split(sep).join("/");
}

export function isSkippedPath(rel: string, skip: readonly string[]): boolean {
	if (!rel) return false;
	return rel.split(/[\\/]/).some((part) => skip.includes(part));
}

export function copyTree(
	src: string,
	dst: string,
	opts: { skip?: readonly string[]; missingOnly?: boolean } = {},
): void {
	const skip = opts.skip ?? SKIP_VCS_AND_DEPS;
	cpSync(src, dst, {
		recursive: true,

		filter: (from, to) => {
			if (isSkippedPath(relative(src, from), skip)) return false;

			if (!opts.missingOnly) return true;
			try {
				return lstatSync(from).isDirectory() || !statExists(to);
			} catch {
				return true;
			}
		},
	});
}

function statExists(path: string): boolean {
	try {
		lstatSync(path);
		return true;
	} catch {
		return false;
	}
}

export function listTreeFiles(root: string, opts: { skip?: readonly string[] } = {}): string[] {
	const skip = opts.skip ?? SKIP_VCS_AND_DEPS;
	const out: string[] = [];
	const walk = (dir: string): void => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (skip.includes(entry.name)) continue;
			const abs = join(dir, entry.name);
			if (entry.isDirectory()) walk(abs);
			else if (entry.isFile()) out.push(toPosixPath(relative(root, abs)));
		}
	};
	walk(root);
	return out.sort();
}

export function pruneTreeFiles(root: string, stale: readonly string[]): void {
	for (const rel of stale) {
		if (!rel || isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) continue;
		const abs = join(root, rel);
		try {
			rmSync(abs, { force: true });
		} catch {
			continue;
		}
		let dir = dirname(abs);
		while (dir !== root && dir.startsWith(root)) {
			try {
				if (readdirSync(dir).length) break;
				rmdirSync(dir);
			} catch {
				break;
			}
			dir = dirname(dir);
		}
	}
}

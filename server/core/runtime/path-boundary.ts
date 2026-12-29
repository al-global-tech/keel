import { realpathSync } from "node:fs";
import {
	assertInsideRoots as assertInsideRootsWith,
	absoluteWithoutCollapse as absoluteWithoutCollapseWith,
	comparablePath as comparablePathWith,
	isInsideRoots as isInsideRootsWith,
	realPathOrNearest as realPathOrNearestWith,
	type PathBoundaryEnv,
} from "../../../server/core/contracts/path-boundary.js";

export { isInsideRootsLexical } from "../../../server/core/contracts/path-boundary.js";
export type { PathBoundaryEnv, PathPlatform } from "../../../server/core/contracts/path-boundary.js";

function hostEnv(platform: "win32" | "posix" = process.platform === "win32" ? "win32" : "posix"): PathBoundaryEnv {
	return {
		cwd: process.cwd(),
		platform,
		realpath: (p) => {
			try {
				return realpathSync.native(p);
			} catch {
				try {
					return realpathSync(p);
				} catch {
					return null;
				}
			}
		},
	};
}

const ENV = hostEnv();

export function realPathOrNearest(raw: string): string {
	return realPathOrNearestWith(raw, ENV);
}

export function isInsideRoots(target: string, roots: readonly string[], base: string = process.cwd()): boolean {
	return isInsideRootsWith(target, roots, base, ENV);
}

export function assertInsideRoots(target: string, roots: readonly string[], label?: string): void {
	assertInsideRootsWith(target, roots, label, ENV);
}

export const __pathBoundaryInternals = {
	absoluteWithoutCollapse: absoluteWithoutCollapseWith,
	comparablePath: comparablePathWith,
	env: ENV,
};

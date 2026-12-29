import { readFileSync } from "node:fs";
import { join } from "node:path";

const DECLARED_FIELDS = ["dependencies", "optionalDependencies", "peerDependencies"];

export function declaredRuntimeDeps(rootPkg) {
	return new Set(DECLARED_FIELDS.flatMap((field) => Object.keys(rootPkg?.[field] ?? {})));
}

export function undeclaredWorkspaceDeps(rootPkg, workspaceDeps = {}) {
	const declared = declaredRuntimeDeps(rootPkg);
	return Object.keys(workspaceDeps).filter((name) => !declared.has(name));
}

export function checkWorkspaceRuntimeDeps(root) {
	const rootPkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	const workspacePkg = JSON.parse(readFileSync(join(root, "keel-engine", "package.json"), "utf8"));
	return {
		rootPkg,
		workspaceDeps: workspacePkg.dependencies ?? {},
		missing: undeclaredWorkspaceDeps(rootPkg, workspacePkg.dependencies ?? {}),
	};
}

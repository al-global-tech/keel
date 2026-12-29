import { homedir } from "node:os";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { WorkspaceHostPort, WorkspaceTarget } from "./core/runtime/contracts/workspace.js";
import { isRemoteWorkspaceUri, resolveWorkspaceSessionDir } from "./core/runtime/remote-workspace.js";

export interface CoreWorkspaceOptions {

	dataDir?: string;

	onChanged?(cwd: string, roots: readonly string[]): void | Promise<void>;
}

const MACHINE_ROOT = "@root";

async function resolveLocalTarget(input: string, from: string): Promise<WorkspaceTarget> {
	const trimmed = input.trim();
	if (!trimmed) throw new Error("路径为空");
	const home = homedir();

	const base = isRemoteWorkspaceUri(from) ? home : from;
	const expanded =
		trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\")
			? resolve(home, trimmed.slice(1))
			: trimmed;
	const abs = resolve(base, expanded);
	const info = await stat(abs);
	if (!info.isDirectory()) throw new Error("路径不是目录");
	return { cwd: abs };
}

export function createCoreWorkspace(options: CoreWorkspaceOptions = {}): WorkspaceHostPort {
	return {
		async resolveTarget(input: string, from: string): Promise<WorkspaceTarget> {
			const trimmed = input.trim();
			if (trimmed === MACHINE_ROOT) {
				throw new Error("请选择一个具体目录作为工作目录（此电脑本身不是目录）");
			}
			if (isRemoteWorkspaceUri(trimmed)) {

				return { cwd: trimmed, sessionCwd: resolveWorkspaceSessionDir(options.dataDir, trimmed) };
			}
			return resolveLocalTarget(trimmed, from);
		},
		onChanged: (cwd, roots) => options.onChanged?.(cwd, roots),
	};
}

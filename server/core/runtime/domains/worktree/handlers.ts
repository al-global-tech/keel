import { resolve } from "node:path";
import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { WorkspacePort } from "../../contracts/files.js";
import type { TransportPort } from "../../contracts/ports.js";
import type { WorktreePort } from "../../contracts/worktree.js";
import type { ServerLang } from "../../i18n.js";
import type { WorktreeInfo } from "../../../../../shared/protocol.js";

export interface WorktreeHandlersOptions {

	worktree?: () => WorktreePort | undefined;

	workspace?: () => WorkspacePort | undefined;

	cwd: string | (() => string);

	currentInfo?(): WorktreeInfo | null | undefined;

	publish?(info: WorktreeInfo | null): void;

	transport: TransportPort;

	getLang?(): ServerLang;
}

export interface WorktreeHandlers {
	refreshWorktreeInfo(): Promise<void>;
	switchWorktree(path: string): Promise<void>;
	removeWorktree(path: string, force?: boolean): Promise<void>;
}

export function createWorktreeHandlers(options: WorktreeHandlersOptions): WorktreeHandlers {
	const cwd = (): string => (typeof options.cwd === "function" ? options.cwd() : options.cwd);
	const lang = (): ServerLang => options.getLang?.() ?? "zh";
	const notice = (level: "info" | "warning" | "error", text: string, textEn: string): void => {
		if (options.transport.isClosed()) return;
		options.transport.send({ type: "notice", level, text, textEn });
	};
	const port = (what: string): WorktreePort => {
		const worktree = options.worktree?.();
		if (!worktree) throw new CoreEngineNotReadyError(what);
		return worktree;
	};
	const workspace = (what: string): WorkspacePort => {
		const target = options.workspace?.();
		if (!target) throw new CoreEngineNotReadyError(what);
		return target;
	};

	const refreshWith = (worktree: WorktreePort): Promise<void> => {
		const at = cwd();
		return worktree.getWorktreeContext(at).then((info) => {
			if (cwd() !== at) return;
			options.publish?.(info);
		});
	};

	return {

		refreshWorktreeInfo(): Promise<void> {
			return refreshWith(port("refreshWorktreeInfo"));
		},

		switchWorktree: (path) => workspace("switchWorktree").setCwd(path),

		removeWorktree(targetPath: string, force?: boolean): Promise<void> {
			const worktree = port("removeWorktree");
			const at = cwd();

			const target = worktree.normalizeWirePath(resolve(at, targetPath));
			const info = options.currentInfo?.();
			const isCurrent = info?.currentPath === target;
			const fallback = info?.mainPath || at;
			return (async () => {
				try {

					if (isCurrent && fallback !== target) await workspace("removeWorktree.setCwd").setCwd(fallback);
					await worktree.removeWorktree(at, target, force, lang);
					await refreshWith(worktree);
					notice("info", `🗑️ 已移除 Git 工作树：${target}`, `🗑️ Removed Git worktree: ${target}`);
				} catch (err) {

					const reason = (err as Error).message;
					notice("error", `移除工作树失败：${reason}`, `Failed to remove worktree: ${reason}`);
					throw err;
				}
			})();
		},
	};
}

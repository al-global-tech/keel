import type { WorktreePort } from "./core/runtime/contracts/worktree.js";
import { getWorktreeContext, normalizeWirePath, removeWorktree } from "./worktree-service.js";

export function createCoreWorktree(): WorktreePort {
	return {
		getWorktreeContext: (cwd) => getWorktreeContext(cwd),
		removeWorktree: (cwd, targetPathInput, force, lang) => removeWorktree(cwd, targetPathInput, force, lang),
		normalizeWirePath: (p) => normalizeWirePath(p),
	};
}

import type { ServerLang } from "../i18n.js";
import type { WorktreeInfo } from "../../../../shared/protocol.js";

export interface WorktreePort {

	getWorktreeContext(cwd: string): Promise<WorktreeInfo | null>;

	removeWorktree(cwd: string, targetPathInput: string, force?: boolean, lang?: () => ServerLang): Promise<void>;

	normalizeWirePath(p: string): string;
}

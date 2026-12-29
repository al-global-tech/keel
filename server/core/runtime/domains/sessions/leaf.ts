import type { MessageEditSession } from "../../contracts/turns.js";

export function restoreLeaf(editor: MessageEditSession, leafId: string | null): void {
	try {
		if (leafId) editor.branch(leafId);
		else editor.resetLeaf();
	} catch {}
	try {
		editor.rebuildMessages();
	} catch {}
}

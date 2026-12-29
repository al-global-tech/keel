export function isEditableTarget(target: EventTarget | null): boolean {
	const node = target instanceof HTMLElement ? target : null;
	if (!node) return false;
	const tag = node.tagName;
	if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
	return node.isContentEditable;
}

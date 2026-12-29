function isMentionInsertion(core: string): boolean {
	return /^[@＠]/.test(core);
}

function escapeRegExp(core: string): string {
	return core.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function shouldSkipInsertion(existing: string, insertion: string): boolean {
	const core = String(insertion ?? "").trim();
	if (!core || !isMentionInsertion(core)) return false;
	const re = new RegExp("(^|[\\s(（\"'“‘[【])" + escapeRegExp(core) + "(?=[\\s,.;:!?，。！？)\\]】」）]|$)");
	return re.test(String(existing ?? ""));
}

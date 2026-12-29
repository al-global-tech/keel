export interface TokenAttachmentLike {
	path?: string;
	name?: string;
	mode?: string;
	quote?: unknown;
}

export function attachmentToken(a: TokenAttachmentLike): string | null {
	if (a.mode === "quote" || a.quote) return null;
	const name = (a.name ?? "").trim();
	if (a.mode === "page" || a.mode === "canvas" || a.mode === "conversation") return name ? `@${name}` : null;
	const base = (a.path ?? "").trim() || name;
	return base ? `@${base}` : null;
}

export interface TokenHit {

	tokenStart: number;
	tokenEnd: number;

	token?: string;
}

const GENERIC_MENTION = /(^|[\s(（"'"“‘[【])(@[^\s@,.;:!?，。！？)\]】」]+)(\s?)$/;

export function resolveTokenBeforeCaret(before: string, pos: number, tokens: readonly string[]): TokenHit | null {
	if (pos <= 0 || !before) return null;
	let best: { token: string; start: number } | null = null;
	for (const token of tokens) {
		if (!token) continue;
		const withSpace = before.endsWith(`${token} `);
		if (!withSpace && !before.endsWith(token)) continue;
		const start = pos - token.length - (withSpace ? 1 : 0);
		if (start > 0 && /[\w.\-/]/.test(before[start - 1])) continue;
		if (!best || token.length > best.token.length) best = { token, start };
	}
	if (best) return { tokenStart: best.start, tokenEnd: pos, token: best.token };
	const gm = GENERIC_MENTION.exec(before);
	if (!gm) return null;
	return { tokenStart: pos - gm[2].length - gm[3].length, tokenEnd: pos };
}

export function resolveTokenAfterCaret(after: string, pos: number, tokens: readonly string[]): TokenHit | null {
	if (!after) return null;
	let best: string | null = null;
	for (const token of tokens) {
		if (token && after.startsWith(token) && (!best || token.length > best.length)) best = token;
	}
	return best ? { tokenStart: pos, tokenEnd: pos + best.length, token: best } : null;
}

export function removeTokenOnce(text: string, token: string): string | null {
	if (!token) return null;
	const at = text.lastIndexOf(token);
	if (at < 0) return null;
	let start = at;
	let end = at + token.length;
	const hadTrailing = text[end] === " ";
	if (hadTrailing) end += 1;
	else if (start > 0 && text[start - 1] === " ") start -= 1;

	if (hadTrailing && end === text.length && start > 0 && text[start - 1] === " ") start -= 1;
	return text.slice(0, start) + text.slice(end);
}

export function renameTokenOnce(text: string, from: string, to: string): string | null {
	if (!from || !to || from === to) return null;
	const at = text.lastIndexOf(from);
	if (at < 0) return null;
	return text.slice(0, at) + to + text.slice(at + from.length);
}

import {
	useEffect,
	useRef,
	type Dispatch,
	type KeyboardEvent as ReactKeyboardEvent,
	type MutableRefObject,
	type RefObject,
	type SetStateAction,
} from "react";
import { attachmentKey } from "../../composer-gate";
import { registerRemoveTokenSink, registerRenameTokenSink } from "../../composer-bridge";
import {
	attachmentToken,
	removeTokenOnce,
	renameTokenOnce,
	resolveTokenAfterCaret,
	resolveTokenBeforeCaret,
} from "../../composer-tokens";

export interface AttachmentTokenItem {
	path: string;
	name?: string;
	mode?: string;
	quote?: unknown;
	key?: string;
	conversationId?: string;
	sessionPath?: string;
	terminalId?: string;
	lines?: { start: number; end: number };
}

export interface RemoveAttachmentOptions {

	keepToken?: boolean;
}

export interface UseComposerAttachmentTokensOptions {
	attachments: readonly AttachmentTokenItem[];
	text: string;
	setText: Dispatch<SetStateAction<string>>;
	taRef: RefObject<HTMLTextAreaElement | null>;
	menuTextRef: MutableRefObject<string>;
	noteComposerEdit: (value: string) => void;
	onRemoveAttachment: (key: string, options?: RemoveAttachmentOptions) => void;
}

function lastIndexForToken(items: readonly AttachmentTokenItem[], token: string): number {
	for (let i = items.length - 1; i >= 0; i -= 1) if (attachmentToken(items[i]) === token) return i;
	return -1;
}

export function useComposerAttachmentTokens({
	attachments,
	text,
	setText,
	taRef,
	menuTextRef,
	noteComposerEdit,
	onRemoveAttachment,
}: UseComposerAttachmentTokensOptions) {

	const latest = useRef({ setText, menuTextRef, noteComposerEdit });
	latest.current = { setText, menuTextRef, noteComposerEdit };
	const textRef = useRef(text);
	textRef.current = text;
	const attachmentsRef = useRef(attachments);
	attachmentsRef.current = attachments;

	const applyText = (next: string) => {
		const { setText, menuTextRef, noteComposerEdit } = latest.current;
		textRef.current = next;
		menuTextRef.current = next;
		setText(next);
		noteComposerEdit(next);
	};

	useEffect(() => {

		registerRemoveTokenSink((token) => {
			const next = removeTokenOnce(textRef.current, token);
			if (next !== null) applyText(next);
		});

		registerRenameTokenSink((from, to) => {
			const next = renameTokenOnce(textRef.current, from, to);
			if (next !== null) applyText(next);
		});
		return () => {
			registerRemoveTokenSink(null);
			registerRenameTokenSink(null);
		};
	}, []);

	const tryDeleteToken = (e: ReactKeyboardEvent<HTMLTextAreaElement>): boolean => {
		if (e.key !== "Backspace" && e.key !== "Delete") return false;
		if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return false;
		const ta = taRef.current;
		if (!ta || ta.selectionStart !== ta.selectionEnd) return false;
		const pos = ta.selectionStart ?? 0;
		const current = textRef.current;
		const list = attachmentsRef.current;
		const known = list.map(attachmentToken).filter((t): t is string => !!t);
		const hit =
			e.key === "Backspace"
				? resolveTokenBeforeCaret(current.slice(0, pos), pos, known)
				: resolveTokenAfterCaret(current.slice(pos), pos, known);
		if (!hit) return false;
		e.preventDefault();
		applyText(current.slice(0, hit.tokenStart) + current.slice(hit.tokenEnd));
		requestAnimationFrame(() => taRef.current?.setSelectionRange(hit.tokenStart, hit.tokenStart));
		if (hit.token) {
			const index = lastIndexForToken(list, hit.token);
			if (index >= 0) onRemoveAttachment(attachmentKey(list[index]), { keepToken: true });
		}
		return true;
	};

	const dropAttachmentsRemovedByEdit = (previous: string, next: string): void => {
		if (previous === next) return;
		let head = 0;
		const min = Math.min(previous.length, next.length);
		while (head < min && previous[head] === next[head]) head += 1;
		let tail = 0;
		while (tail < min - head && previous[previous.length - 1 - tail] === next[next.length - 1 - tail]) tail += 1;
		let removed = previous.slice(head, previous.length - tail);
		if (!removed) return;
		const list = attachmentsRef.current;
		for (let i = list.length - 1; i >= 0; i -= 1) {
			const token = attachmentToken(list[i]);
			if (!token) continue;
			const at = removed.lastIndexOf(token);
			if (at < 0) continue;
			removed = removed.slice(0, at) + removed.slice(at + token.length);
			onRemoveAttachment(attachmentKey(list[i]), { keepToken: true });
		}
	};

	return { tryDeleteToken, dropAttachmentsRemovedByEdit };
}

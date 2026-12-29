import type { DraftAttachment } from "./composer-draft";

export interface ComposerPayload {
	text?: string;
	attachments?: DraftAttachment[];
}

export interface ComposerTarget {
	compose(payload: ComposerPayload): boolean;
	insertText(text: string): boolean;
	focus(): boolean;
	removeToken?(token: string): boolean;
}

let activeTarget: { target: ComposerTarget } | null = null;

export function getComposerTarget(): ComposerTarget | null {
	return activeTarget?.target ?? null;
}

export function registerComposerTarget(target: ComposerTarget): () => void {
	const registration = { target };
	activeTarget = registration;
	return () => {
		if (activeTarget === registration) activeTarget = null;
	};
}

type DraftSink = (text: string) => void;
type AttachmentSink = (items: DraftAttachment[]) => void;
type FocusSink = () => void;
type AttachmentRestoreSink = (items: DraftAttachment[]) => void;
export interface InsertOptions {

	dedupe?: boolean;
}
type InsertSink = (text: string, options?: InsertOptions) => void;

let draftSink: DraftSink | null = null;
let attachmentSink: AttachmentSink | null = null;
let attachmentRestoreSink: AttachmentRestoreSink | null = null;
let focusSink: FocusSink | null = null;
let insertSink: InsertSink | null = null;
let removeTokenSink: ((token: string) => void) | null = null;
let renameTokenSink: ((from: string, to: string) => void) | null = null;

export function registerInsertSink(fn: InsertSink | null): void {
	insertSink = fn;
}

export function registerRemoveTokenSink(fn: ((token: string) => void) | null): void {
	removeTokenSink = fn;
}

export function registerRenameTokenSink(fn: ((from: string, to: string) => void) | null): void {
	renameTokenSink = fn;
}

export function insertTextAtCursor(text: string, options?: InsertOptions): boolean {
	if (activeTarget) return activeTarget.target.insertText(text);
	if (!insertSink) return false;
	insertSink(text, options);
	return true;
}

export function removeTokenFromComposer(token: string): boolean {
	if (activeTarget) return activeTarget.target.removeToken?.(token) ?? false;
	if (!removeTokenSink) return false;
	removeTokenSink(token);
	return true;
}

export function renameTokenInComposer(from: string, to: string): boolean {
	if (!renameTokenSink) return false;
	renameTokenSink(from, to);
	return true;
}

export function registerDraftSink(fn: DraftSink | null): void {
	draftSink = fn;
}

export function registerAttachmentSink(fn: AttachmentSink | null): void {
	attachmentSink = fn;
}

export function registerAttachmentRestoreSink(fn: AttachmentRestoreSink | null): void {
	attachmentRestoreSink = fn;
}

export function restoreComposerAttachments(items: DraftAttachment[]): boolean {
	if (!attachmentRestoreSink) return false;
	attachmentRestoreSink(items);
	return true;
}

export function registerFocusSink(fn: FocusSink | null): void {
	focusSink = fn;
}

export function focusComposer(): boolean {
	if (activeTarget) return activeTarget.target.focus();
	if (!focusSink) return false;
	focusSink();
	return true;
}

let lastSessionSwitchInitiatedAt = 0;
let sessionSwitchSink: (() => void) | null = null;

export function registerSessionSwitchSink(fn: (() => void) | null): void {
	sessionSwitchSink = fn;
}

export function notifySessionSwitch(): void {
	lastSessionSwitchInitiatedAt = Date.now();
	sessionSwitchSink?.();
	focusComposer();
}

export function getLastSessionSwitchTime(): number {
	return lastSessionSwitchInitiatedAt;
}

export function isComposerReady(): boolean {
	return Boolean(activeTarget || draftSink || attachmentSink);
}

export function resetComposerSinks(): void {
	activeTarget = null;
	draftSink = null;
	attachmentSink = null;
	attachmentRestoreSink = null;
	focusSink = null;
	insertSink = null;
	removeTokenSink = null;
	renameTokenSink = null;
	lastSessionSwitchInitiatedAt = 0;
	sessionSwitchSink = null;
}

export function composeToComposer(payload: ComposerPayload): boolean {
	const text = typeof payload?.text === "string" ? payload.text : "";
	const attachments = Array.isArray(payload?.attachments) ? payload.attachments : [];
	const wantsText = text.trim() !== "";
	const wantsAttachments = attachments.length > 0;
	if (!wantsText && !wantsAttachments) return false;
	if (activeTarget) return activeTarget.target.compose({ text, attachments });
	if (wantsText && !draftSink) return false;
	if (wantsAttachments && !attachmentSink) return false;
	if (wantsAttachments) attachmentSink?.(attachments);
	if (wantsText) draftSink?.(text);
	return true;
}

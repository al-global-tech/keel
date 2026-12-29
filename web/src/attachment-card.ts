import type { AttachmentCardDetails } from "../../shared/attachment-cards.js";
import type { MessageKey } from "./i18n/catalog";
import type { Translate } from "./i18n";

export type AttachmentKind =
	| "image"
	| "bridged"
	| "page"
	| "conversation"
	| "canvas"
	| "terminal"
	| "quote"
	| "folder"
	| "upload"
	| "lines"
	| "inline"
	| "file";

export type CardPathKind = "none" | "text" | "link" | "preview";
export type CardRefNote = "none" | "file" | "folder";

export type BadgeKey = MessageKey;

export interface AttachmentCardView {
	kind: AttachmentKind;

	icon: string;

	badge: { key: BadgeKey; params?: Record<string, string | number>; withSize?: boolean };
	path: CardPathKind;

	expandable: boolean;
	refnote: CardRefNote;

	cardClass: string;

	badgeClass: string;
}

export function attachmentKind(details: AttachmentCardDetails): AttachmentKind {
	if (details.mode === "quote") return "quote";
	if (details.type === "folder" || details.isDir) return "folder";
	if (details.mode === "page") return "page";
	if (details.mode === "conversation") return "conversation";
	if (details.mode === "canvas") return "canvas";
	if (details.mode === "terminal") return "terminal";

	if (details.mode === "inline") return "inline";
	if (details.mode === "lines") return "lines";
	if (details.mode === "image") return "image";
	if (details.mode === "bridged") return "bridged";
	if (details.upload) return "upload";
	return "file";
}

export function attachmentKindOfAttachment(att: {
	mode?: string;
	path?: string;
	type?: "folder";
	isDir?: boolean;
	upload?: boolean;
	imageData?: string;
	imageUrl?: string;
	mimeType?: string;
	uploadPath?: string;
	fileData?: string;
	attachmentHash?: string;
	terminalId?: string;
}): AttachmentKind {

	if (att.imageData || att.imageUrl || att.mimeType?.startsWith("image/")) return "image";
	return attachmentKind({
		mode: att.mode as AttachmentCardDetails["mode"],
		path: att.path,
		type: att.type,
		isDir: att.isDir,
		upload: att.upload ?? Boolean(att.uploadPath || att.fileData || att.attachmentHash),
	});
}

const ICON: Record<AttachmentKind, string> = {
	image: "attachment",
	bridged: "attachment",
	page: "browser",
	conversation: "message",
	canvas: "share",
	terminal: "desktop",
	quote: "attachment",
	folder: "folder",
	upload: "file",
	lines: "attachment",
	inline: "attachment",
	file: "attachment",
};

export function attachmentIcon(kind: AttachmentKind): string {
	return ICON[kind];
}

export function openablePath(details: AttachmentCardDetails): string | null {
	const kind = attachmentKind(details);
	if (kind !== "file" && kind !== "upload" && kind !== "lines" && kind !== "image" && kind !== "bridged") {
		return null;
	}
	const path = details.path?.trim();
	return path ? path : null;
}

export function attachmentCardView(details: AttachmentCardDetails, opts: { hasImage: boolean }): AttachmentCardView {
	const declared = attachmentKind(details);

	const kind = opts.hasImage && (declared === "file" || declared === "upload") ? "image" : declared;
	const path = openablePath(details);
	const expandable = opts.hasImage || kind === "lines" || kind === "inline" || kind === "bridged";
	const cardClass = (variant: string | null): string => (variant ? `attachcard ${variant}` : "attachcard");
	const view = (v: Omit<AttachmentCardView, "kind" | "expandable">): AttachmentCardView => ({ ...v, kind, expandable });
	switch (kind) {
		case "image":
			return view({
				icon: ICON[kind],
				badge: { key: "image" },
				path: path ? "preview" : "none",
				refnote: "none",
				cardClass: cardClass(null),
				badgeClass: "inline",
			});
		case "bridged":
			return view({
				icon: ICON[kind],
				badge: { key: "bridgedVision" },
				path: path ? "preview" : "none",
				refnote: "none",
				cardClass: cardClass(null),
				badgeClass: "bridged",
			});
		case "inline":

			return view({
				icon: ICON[kind],
				badge: { key: "inlineLines", params: { n: details.lines ?? 1 } },
				path: path ? "preview" : "none",
				refnote: "none",
				cardClass: cardClass(null),
				badgeClass: "inline",
			});
		case "lines":
			return view({
				icon: ICON[kind],
				badge: {
					key: "inlineLinesRange",
					params: { start: details.startLine ?? 1, end: details.endLine ?? details.startLine ?? 1 },
				},
				path: path ? "preview" : "none",
				refnote: "none",
				cardClass: cardClass(null),
				badgeClass: "lines",
			});
		case "page":
			return view({
				icon: ICON[kind],
				badge: { key: "attachPageShort" },
				path: "link",
				refnote: "none",
				cardClass: cardClass("page"),
				badgeClass: "page",
			});
		case "conversation":

			return view({
				icon: ICON[kind],
				badge: { key: "attachConversationShort" },
				path: details.path ? "text" : "none",
				refnote: "none",
				cardClass: cardClass("conversation"),
				badgeClass: "conversation",
			});
		case "canvas":

			return view({
				icon: ICON[kind],
				badge: { key: "canvasTab" },
				path: details.path ? "text" : "none",
				refnote: "none",
				cardClass: cardClass("reference"),
				badgeClass: "ref",
			});
		case "terminal":

			return view({
				icon: ICON[kind],
				badge: { key: "terminal" },
				path: "none",
				refnote: "none",
				cardClass: cardClass("reference"),
				badgeClass: "ref",
			});
		case "folder":
			return view({
				icon: ICON[kind],
				badge: { key: "folderRefShort" },
				path: details.path ? "text" : "none",
				refnote: "folder",
				cardClass: cardClass("reference"),
				badgeClass: "ref",
			});
		case "quote":

			return view({
				icon: ICON[kind],
				badge: { key: "refOnlyShort" },
				path: "none",
				refnote: "none",
				cardClass: cardClass(null),
				badgeClass: "inline",
			});
		case "upload":
		case "file":
			return view({
				icon: ICON[kind],
				badge: { key: "refOnlyShort", withSize: true },
				path: path ? "preview" : "none",
				refnote: "file",
				cardClass: cardClass("reference"),
				badgeClass: "ref",
			});
	}
}

export function attachmentLabel(
	kind: Exclude<AttachmentKind, "quote">,
	input: { name?: string; path?: string; lines?: { start: number; end: number } },
	t: Translate,
): string {
	const path = input.path ?? "";
	const base = path.split("/").pop() || path;
	const name = input.name ?? base;
	switch (kind) {
		case "image":
		case "bridged":
			return t("attachImage", { name });
		case "upload":
			return t("attachFile", { name });
		case "folder":
			return t("folderRef", { path });
		case "page":
			return t("attachPage", { name });
		case "canvas":
			return `${t("canvasTab")} · ${name}`;
		case "terminal":
			return t("attachTerminal", { name });
		case "conversation":
			return t("attachConversation", { name });
		case "inline":
			return t("attachContent", { path: base });
		case "lines":
			return t("attachLines", {
				path: base,
				start: input.lines?.start ?? 1,
				end: input.lines?.end ?? input.lines?.start ?? 1,
			});
		case "file":
			return t("refOnly", { path: base });
	}
}

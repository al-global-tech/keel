import type { TextQuote } from "./protocol-attachments.js";

export type AttachmentCardMode =
	"inline" | "reference" | "lines" | "image" | "bridged" | "page" | "conversation" | "quote" | "canvas" | "terminal";

export interface AttachmentCardDetails {
	mode?: AttachmentCardMode;
	name?: string;

	path?: string;
	size?: number;

	lines?: number;
	startLine?: number;
	endLine?: number;

	type?: "folder";
	isDir?: boolean;
	title?: string;

	upload?: boolean;
	attachmentHash?: string;
	attachmentUrl?: string;
	quote?: TextQuote;
	conversationId?: string;
	sessionPath?: string;
	terminalId?: string;
}

export type AttachmentCardSource =
	| { kind: "quote"; quote: TextQuote }
	| { kind: "page"; url: string; title: string }
	| { kind: "conversation"; name: string; conversationId?: string; sessionPath?: string }
	| { kind: "canvas"; graphId: string; title: string }
	| { kind: "terminal"; terminalId: string; title: string }
	| {
			kind: "image";
			name: string;
			path?: string;
			size?: number;
			attachmentHash?: string;
			attachmentUrl?: string;
	  }
	| {
			kind: "bridged";
			name: string;
			path?: string;
			size?: number;
			attachmentHash?: string;
			attachmentUrl?: string;
	  }
	| { kind: "upload"; name: string; path: string; size?: number; attachmentHash?: string; attachmentUrl?: string }
	| { kind: "folder"; name: string; path: string }
	| { kind: "file"; name: string; path: string; size?: number; lines?: { start: number; end: number } };

export function attachmentCardDetails(source: AttachmentCardSource): AttachmentCardDetails {
	switch (source.kind) {
		case "quote":
			return { mode: "quote", quote: source.quote };
		case "page":
			return { name: source.title, path: source.url, mode: "page" };
		case "conversation":
			return {
				name: source.name,
				path: source.conversationId ?? source.sessionPath,
				mode: "conversation",
				conversationId: source.conversationId,
				sessionPath: source.sessionPath,
			};
		case "canvas":
			return { mode: "canvas", path: source.graphId, name: source.title, title: source.title };
		case "terminal":

			return { mode: "terminal", path: "", name: source.title, terminalId: source.terminalId };
		case "image":
			return {
				mode: "image",
				name: source.name,
				...(source.path ? { path: source.path } : {}),
				...(source.size !== undefined ? { size: source.size } : {}),
				...(source.attachmentHash ? { attachmentHash: source.attachmentHash } : {}),
				...(source.attachmentUrl ? { attachmentUrl: source.attachmentUrl } : {}),
			};
		case "bridged":
			return {
				mode: "bridged",
				name: source.name,
				...(source.path ? { path: source.path } : {}),
				...(source.size !== undefined ? { size: source.size } : {}),
				...(source.attachmentHash ? { attachmentHash: source.attachmentHash } : {}),
				...(source.attachmentUrl ? { attachmentUrl: source.attachmentUrl } : {}),
			};
		case "upload":
			return {
				mode: "reference",
				name: source.name,
				path: source.path,
				upload: true,
				...(source.size !== undefined ? { size: source.size } : {}),
				...(source.attachmentHash ? { attachmentHash: source.attachmentHash } : {}),
				...(source.attachmentUrl ? { attachmentUrl: source.attachmentUrl } : {}),
			};
		case "folder":
			return { name: source.name, path: source.path, mode: "reference", type: "folder", isDir: true };
		case "file":
			return {
				name: source.name,
				path: source.path,
				...(source.size !== undefined ? { size: source.size } : {}),
				...(source.lines
					? {
							mode: "lines" as const,
							lines: source.lines.end - source.lines.start + 1,
							startLine: source.lines.start,
							endLine: source.lines.end,
						}
					: { mode: "reference" as const }),
			};
	}
}

export interface TextQuote {
	text: string;
	messageId: string;
	role: string;
	sessionId?: string;
}

export interface PromptAttachment {
	path: string;
	mode?: "inline" | "reference" | "lines" | "page" | "conversation" | "quote" | "canvas" | "terminal";
	quote?: TextQuote;

	terminalId?: string;
	conversationId?: string;
	sessionPath?: string;
	lines?: { start: number; end: number };

	imageData?: string;
	fileData?: string;
	uploadPath?: string;

	attachmentHash?: string;

	attachmentUrl?: string;
	mimeType?: string;
	name?: string;
	size?: number;

	isDir?: boolean;
}

export type QueuedPromptAttachment = Omit<PromptAttachment, "imageData" | "fileData">;

export interface QueuedImageRef {
	attachmentHash: string;
	mimeType: string;
	name?: string;
}

import type { QueuedPromptAttachment } from "./protocol-attachments.js";

export interface ComposerDraftValue {
	text: string;
	attachments: QueuedPromptAttachment[];
	ts: number;
}

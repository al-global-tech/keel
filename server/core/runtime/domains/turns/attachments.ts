import type { AttachmentContext, AttachmentsPort } from "../../contracts/attachments.js";
import type { TurnImageContent } from "../../contracts/session.js";
import type { PromptAttachment, QueuedImageRef, QueuedPromptAttachment } from "../../../../../shared/protocol.js";
import { formatStreamingPrompt } from "../../../../../shared/text-quote.js";

export interface PrepareUserTurnInput {
	text: string;
	port?: AttachmentsPort;
	ctx: AttachmentContext;
	attachments?: readonly PromptAttachment[];
	notice?(level: "warning", text: string, textEn: string): void;
}

export interface PreparedUserTurn {
	text: string;
	visibleText: string;
	images: TurnImageContent[];
	queuedImages: QueuedImageRef[];
	attachments: QueuedPromptAttachment[];
}

export async function prepareUserTurn(input: PrepareUserTurnInput): Promise<PreparedUserTurn> {
	const attachments = [...(input.attachments ?? [])];
	const base: PreparedUserTurn = {
		text: input.text,
		visibleText: input.text,
		images: [],
		queuedImages: [],
		attachments: [],
	};
	if (attachments.length === 0) return base;
	if (!input.port) {
		input.notice?.(
			"warning",
			"附件未随这条消息发出：这条连接的附件通道未接线（消息正文已发送）。",
			"Attachments were not sent with this message: the attachment channel is not wired (the text was sent).",
		);
		return base;
	}

	const prepared = await input.port.prepare(input.ctx, attachments);
	return {
		text: formatStreamingPrompt(input.text, prepared.textAsides, prepared.quotes, prepared.imageNames),
		visibleText: input.text,
		images: prepared.images,
		queuedImages: prepared.queuedImages,
		attachments: prepared.queuedAttachments,
	};
}

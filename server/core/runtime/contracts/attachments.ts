import type {
	PromptAttachment,
	QueuedImageRef,
	QueuedPromptAttachment,
	ServerMessage,
	TerminalInfo,
	TextQuote,
} from "../../../../shared/protocol.js";
import type { TurnImageContent } from "./session.js";
import type { ClientSettings } from "../settings-schema.js";

export interface AttachmentContext {

	clientId: string;

	cwd: string;

	emit(msg: ServerMessage): void;

	settings: ClientSettings;

	getLang?(): string;

	session?: unknown;

	resolveTerminal?(terminalId: string): TerminalInfo | undefined;
}

export interface PreparedAttachmentParts {

	images: TurnImageContent[];

	textAsides: string[];

	imageNames: string[];

	quotes: TextQuote[];

	queuedImages: QueuedImageRef[];

	queuedAttachments: QueuedPromptAttachment[];
}

export interface AttachmentsPort {

	prepare(ctx: AttachmentContext, attachments: readonly PromptAttachment[]): Promise<PreparedAttachmentParts>;

	hydrateImages(
		images: readonly QueuedImageRef[],
		notice?: (level: "warning", text: string, textEn: string) => void,
	): Promise<TurnImageContent[]>;
}

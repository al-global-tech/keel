import type { MessageKey } from "./i18n/catalog";

export interface SendableAttachment {
	path: string;
	mode?: string;
	key?: string;
	conversationId?: string;
	sessionPath?: string;
	terminalId?: string;
}

export interface SendBlock {
	level: "warning" | "error";

	key: MessageKey;
}

export interface SendGateInput {
	attachments: readonly SendableAttachment[];

	conversationRefSupported: boolean;
}

export function hasSendableContent(text: string, attachments: readonly SendableAttachment[] | undefined): boolean {
	return Boolean(text.trim()) || Boolean(attachments && attachments.length > 0);
}

export function attachmentKey(a: SendableAttachment): string {
	if (a.key) return a.key;
	if (a.mode === "conversation") return `conv|${a.conversationId ?? ""}|${a.sessionPath ?? ""}`;

	if (a.mode === "terminal" && a.terminalId) return `terminal|${a.terminalId}`;
	return a.path;
}

export function sendBlockedReason(input: SendGateInput): SendBlock | null {
	const { attachments, conversationRefSupported } = input;
	if (!conversationRefSupported && attachments.some((a) => a.mode === "conversation")) {
		return { level: "warning", key: "chatInputConversationRefUnsupported" };
	}
	return null;
}

export interface MaterialAttachment {
	path: string;
	imageData?: string;
	fileData?: string;
	name?: string;
	mimeType?: string;
}

export interface GoalMaterialBlob {
	name?: string;
	mimeType?: string;

	data: string;
}

export interface GoalMaterialsProjection {

	materials: string[];

	blobs: GoalMaterialBlob[];

	unusable: string[];
}

export function goalMaterialsOf(attachments: readonly MaterialAttachment[]): GoalMaterialsProjection {
	const materials: string[] = [];
	const blobs: GoalMaterialBlob[] = [];
	const unusable: string[] = [];
	for (const a of attachments) {
		const path = (a.path ?? "").trim();
		if (path) {
			if (!materials.includes(path)) materials.push(path);
			continue;
		}
		const data = (a.imageData ?? a.fileData ?? "").trim();
		if (data) {

			blobs.push({
				...(a.name ? { name: a.name } : {}),
				...(a.mimeType ? { mimeType: a.mimeType } : {}),
				data,
			});
			continue;
		}
		unusable.push(a.name?.trim() || "(unnamed)");
	}
	return { materials, blobs, unusable };
}

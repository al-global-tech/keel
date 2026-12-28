import type { PromptAttachment } from "../shared/protocol.js";
import { readAttachment } from "./core/runtime/attachment-store.js";
import { CLIENT_ID_PATTERN, saveUpload } from "./uploads.js";

const INLINE_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const HASH_PATTERN = /^[0-9a-f]{64}$/i;

export interface MaterializeHashOptions {
	readonly clientId: string;
	readonly dataDir?: string;
	readonly maxInlineImageBytes?: number;
}

/**
 * Resolves CAS-backed attachments (`attachmentHash`) into the inline `imageData` or
 * per-client `uploadPath` shapes the prompt builders already understand. Items that
 * already carry inline bytes or a path are left untouched so uploads still in flight
 * (or legacy inline payloads) keep their existing behavior.
 */
export async function materializeAttachmentHashes(
	attachments: readonly PromptAttachment[] | undefined,
	opts: MaterializeHashOptions,
): Promise<PromptAttachment[]> {
	const list = attachments ?? [];
	if (list.length === 0) return [...list];
	const clientId = CLIENT_ID_PATTERN.test(opts.clientId) ? opts.clientId : "universal";
	let changed = false;
	const resolved = await Promise.all(
		list.map(async (item): Promise<PromptAttachment> => {
			const hash = typeof item?.attachmentHash === "string" ? item.attachmentHash : "";
			if (!HASH_PATTERN.test(hash)) return item;
			if (item.imageData !== undefined || item.fileData !== undefined || item.uploadPath !== undefined) {
				return item;
			}
			const stored = await readAttachment(hash.toLowerCase());
			if (!stored) throw new Error(`Attachment ${hash} is missing from attachment store`);
			const mimeType = (stored.mimeType || item.mimeType || "application/octet-stream").toLowerCase();
			const maxInline = opts.maxInlineImageBytes;
			if (INLINE_IMAGE_MIMES.has(mimeType) && (maxInline === undefined || stored.buffer.byteLength <= maxInline)) {
				changed = true;
				return {
					...item,
					mimeType,
					imageData: `data:${mimeType};base64,${stored.buffer.toString("base64")}`,
					attachmentHash: undefined,
					fileData: undefined,
					uploadPath: undefined,
				};
			}
			const name = item.name?.trim() || (mimeType.startsWith("image/") ? "image.png" : "attachment.bin");
			const saved = saveUpload(clientId, name, stored.buffer, opts.dataDir);
			changed = true;
			return {
				...item,
				path: "",
				uploadPath: saved.abs,
				name: saved.displayName,
				size: stored.buffer.byteLength,
				mimeType,
				attachmentHash: undefined,
				fileData: undefined,
				imageData: undefined,
			};
		}),
	);
	return changed ? resolved : (list as PromptAttachment[]);
}

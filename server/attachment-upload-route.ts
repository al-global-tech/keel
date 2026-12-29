import type { Express, Request } from "express";
import { saveAttachment } from "./attachment-store.js";

export function registerAttachmentUploadRoute(app: Express, getMaxBytes: (clientId: string) => number): void {
	app.post("/api/attachment", async (req: Request, res) => {
		const clientId = typeof req.query.clientId === "string" ? req.query.clientId : "";
		const name = typeof req.query.name === "string" ? req.query.name : "";
		const rawMime = typeof req.query.mimeType === "string" ? req.query.mimeType : "";
		const mimeType = /^[\w.+-]+\/[\w.+-]+$/.test(rawMime) ? rawMime : "application/octet-stream";
		try {
			const maxBytes = getMaxBytes(clientId);
			const lengthHeader = req.headers["content-length"];
			const length = lengthHeader === undefined ? undefined : Number(lengthHeader);
			if (length !== undefined && (!Number.isSafeInteger(length) || length < 0))
				throw new Error("Invalid content length");
			if (length !== undefined && length > maxBytes) {
				res.status(413).send("Attachment exceeds size limit");
				return;
			}
			const budget = length ?? maxBytes;
			const chunks: Buffer[] = [];
			let bytes = 0;
			for await (const chunk of req.iterator({ destroyOnReturn: false })) {
				const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
				bytes += data.length;
				if (bytes > budget) {
					res.status(413).send("Attachment exceeds size limit");
					return;
				}
				chunks.push(data);
			}
			if (length !== undefined && bytes !== length) throw new Error("Incomplete upload");
			if (bytes === 0) throw new Error("Empty attachment");
			const ext = /^\.[A-Za-z0-9]{1,10}$/.test(name.slice(name.lastIndexOf(".")))
				? name.slice(name.lastIndexOf("."))
				: undefined;
			const stored = await saveAttachment(Buffer.concat(chunks, bytes), mimeType, ext);
			res.json({ hash: stored.hash, url: stored.url, size: stored.size, mimeType: stored.mimeType });
		} catch (err) {
			if (!res.headersSent && !res.destroyed) res.status(400).send(err instanceof Error ? err.message : String(err));
		}
	});
}

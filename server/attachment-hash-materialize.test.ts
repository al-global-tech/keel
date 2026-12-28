import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initAttachmentStore, saveAttachment } from "./core/runtime/attachment-store.js";
import { materializeAttachmentHashes } from "./attachment-hash-materialize.js";
import { materializeUploads } from "./universal/universal-attachments.js";
import { buildUserContent } from "./keel-engine/keel-turn.js";

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "pi-att-hash-"));
	initAttachmentStore(join(dir, "store-data"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe("materializeAttachmentHashes (#1245)", () => {
	it("turns a hash-only image attachment into inline imageData consumable by materializeUploads", async () => {
		const png = Buffer.from(
			"89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
			"hex",
		);
		const stored = await saveAttachment(png, "image/png");
		const out = await materializeAttachmentHashes(
			[{ path: "", name: "pasted.png", mimeType: "image/png", size: png.length, attachmentHash: stored.hash }],
			{ clientId: "client-1", dataDir: join(dir, "uploads") },
		);
		expect(out[0].imageData).toBe(`data:image/png;base64,${png.toString("base64")}`);
		expect(out[0].attachmentHash).toBeUndefined();
		const materialized = materializeUploads(out, {
			clientId: "client-1",
			dataDir: join(dir, "uploads"),
			maxInlineImageBytes: 10 * 1024 * 1024,
		});
		expect(materialized[0].imageData).toBeTruthy();
		expect(materialized[0].path).toBeFalsy();
	});

	it("writes non-image hash attachments under the client upload dir so native CLI and keel find them", async () => {
		const body = Buffer.from("hello attachment hash");
		const stored = await saveAttachment(body, "text/plain", ".txt");
		const out = await materializeAttachmentHashes(
			[{ path: "", name: "note.txt", mimeType: "text/plain", attachmentHash: stored.hash }],
			{ clientId: "client-2", dataDir: join(dir, "data") },
		);
		expect(out[0].uploadPath).toBeTruthy();
		expect(out[0].uploadPath).toContain(join("uploads", "client-2"));
		expect(out[0].size).toBe(body.length);
		expect(buildUserContent("check", out)).toContain(out[0].uploadPath!);
	});

	it("leaves already-inline or uploadPath-backed items untouched", async () => {
		const items = [
			{ path: "", name: "a.png", imageData: "data:image/png;base64,AAAA", attachmentHash: "a".repeat(64) },
			{ path: "", name: "b.txt", uploadPath: "D:/existing.txt" },
		];
		const out = await materializeAttachmentHashes(items, { clientId: "client-3", dataDir: dir });
		expect(out).toBe(items);
	});

	it("rejects missing CAS objects instead of silently dropping the attachment", async () => {
		await expect(
			materializeAttachmentHashes([{ path: "", name: "gone.bin", attachmentHash: "f".repeat(64) }], {
				clientId: "client-4",
				dataDir: dir,
			}),
		).rejects.toThrow(/missing from attachment store/);
	});
});

describe("session id shape (#1246)", () => {
	it("extracts non-UUID session ids from transcript filenames while keeping UUID normalization", async () => {
		const { sessionIdFromFileName, isValidSessionIdShape } = await import("./core/runtime/session-id-shape.js");
		expect(sessionIdFromFileName("2026-12-28T00-00-00_sched-MyTask.jsonl")).toBe("sched-MyTask");
		expect(sessionIdFromFileName("2026-12-28T00-00-00_11111111-2222-3333-4444-555555555555.jsonl")).toBe(
			"11111111-2222-3333-4444-555555555555",
		);
		expect(sessionIdFromFileName("plain.jsonl")).toBeUndefined();
		expect(isValidSessionIdShape("..")).toBe(false);
		expect(isValidSessionIdShape("a/b")).toBe(false);
	});

	it("materializes native CLI hash-only attachments into per-client upload paths", async () => {
		const { materializeNativeCliReferences } = await import("./native-cli-references.js");
		const body = Buffer.from("cli attachment body");
		const stored = await saveAttachment(body, "text/plain", ".txt");
		const clientId = "client-native-1";
		const out = await materializeNativeCliReferences([{ path: "", name: "doc.txt", attachmentHash: stored.hash }], {
			clientId,
			dataDir: join(dir, "cli-data"),
			pasteText: "",
			settings: { attachments: { maxUploadMb: 10 } },
		} as any);
		expect(out[0].uploadPath).toBeTruthy();
		expect(out[0].uploadPath).toContain(clientId);
	});
});

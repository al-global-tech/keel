import { promises as fsPromises } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { setImmediate } from "node:timers/promises";
import { classifyTranscriptLine, type TranscriptLineMeta } from "./compaction-markers.js";

const CHUNK_BYTES = 512 * 1024;

export type TranscriptScanReason =
	"clean" | "pending-marker" | "duplicate-id" | "cycle" | "branch-order" | "unreadable";

export interface TranscriptScanResult {

	clean: boolean;
	reason: TranscriptScanReason;
}

class TranscriptScanState {
	reason: TranscriptScanReason | null = null;

	private readonly entries = new Map<string, string | null>();

	private readonly parents = new Set<string>();

	private readonly headerIds = new Set<string>();
	private tailId: string | null = null;
	private sawEntry = false;
	private headerAfterEntry = false;

	accept(line: string): boolean {
		const meta: TranscriptLineMeta = classifyTranscriptLine(line);
		if (!meta.entity || meta.id === null) return false;
		const id = meta.id;
		if (this.entries.has(id) || this.headerIds.has(id)) {
			this.reason = "duplicate-id";
			return true;
		}
		if (meta.header) {
			this.headerIds.add(id);
			if (this.sawEntry) this.headerAfterEntry = true;
			return false;
		}
		if (meta.marker === "pending") {
			this.reason = "pending-marker";
			return true;
		}
		this.sawEntry = true;
		this.entries.set(id, meta.parentId);
		if (meta.parentId !== null) this.parents.add(meta.parentId);
		this.tailId = id;
		return false;
	}

	verdict(): TranscriptScanResult {
		if (this.reason) return { clean: false, reason: this.reason };
		if (this.headerAfterEntry) return { clean: false, reason: "branch-order" };
		if (this.entries.size === 0) return { clean: true, reason: "clean" };
		if (this.hasCycle()) return { clean: false, reason: "cycle" };
		let leaf: string | null = null;
		let leaves = 0;
		for (const id of this.entries.keys()) {
			if (this.parents.has(id)) continue;
			leaves += 1;
			leaf = id;
			if (leaves > 1) break;
		}

		if (leaves === 1 && leaf === this.tailId) return { clean: true, reason: "clean" };
		return { clean: false, reason: "branch-order" };
	}

	private hasCycle(): boolean {
		const completed = new Set<string>();
		for (const [id, parent] of this.entries) {
			if (completed.has(id)) continue;
			const seen = new Set<string>([id]);
			let cur = parent;
			while (cur !== null && !completed.has(cur)) {
				if (seen.has(cur)) return true;
				seen.add(cur);
				const next = this.entries.get(cur);
				if (next === undefined) break;
				cur = next;
			}
			for (const s of seen) completed.add(s);
		}
		return false;
	}
}

export async function scanTranscriptForRepair(filePath: string): Promise<TranscriptScanResult> {
	let fh: fsPromises.FileHandle;
	try {
		fh = await fsPromises.open(filePath, "r");
	} catch {
		return { clean: false, reason: "unreadable" };
	}
	try {
		const state = new TranscriptScanState();
		const decoder = new StringDecoder("utf8");

		let pending: string[] = [];
		let pos = 0;
		const feed = (text: string): boolean => {
			let start = 0;
			let nl: number;
			while ((nl = text.indexOf("\n", start)) !== -1) {
				const piece = text.slice(start, nl);
				const line = pending.length > 0 ? pending.join("") + piece : piece;
				pending = [];
				if (state.accept(line)) return false;
				start = nl + 1;
			}
			if (start < text.length) pending.push(text.slice(start));
			return true;
		};
		for (;;) {
			const buf = Buffer.allocUnsafe(CHUNK_BYTES);
			const { bytesRead } = await fh.read(buf, 0, CHUNK_BYTES, pos);
			if (bytesRead === 0) break;
			pos += bytesRead;
			if (!feed(decoder.write(buf.subarray(0, bytesRead)))) {
				return { clean: false, reason: state.reason as TranscriptScanReason };
			}
			await setImmediate();
		}
		feed(decoder.end());
		if (pending.length > 0) state.accept(pending.join(""));
		return state.verdict();
	} catch {
		return { clean: false, reason: "unreadable" };
	} finally {
		await fh.close().catch(() => {});
	}
}

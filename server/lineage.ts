import { type SessionKey, sessionKeyId } from "../shared/session.js";

export interface LineageEdge {
	parent: SessionKey;
	depth: number;
}

const MAX_DEPTH = 16;

export class LineageIndex {

	private readonly edges = new Map<string, LineageEdge & { child: SessionKey }>();

	private readonly children = new Map<string, Map<string, SessionKey>>();

	setEdge(child: SessionKey, parent: SessionKey | undefined, depth = 1): void {
		const childId = sessionKeyId(child);
		this.detach(childId);
		if (!parent) return;
		const parentId = sessionKeyId(parent);
		if (parentId === childId) return;
		if (this.wouldCycle(parentId, childId)) return;
		const d = Math.max(1, Math.min(MAX_DEPTH, Math.floor(depth) || 1));
		this.edges.set(childId, { parent, depth: d, child });
		let set = this.children.get(parentId);
		if (!set) {
			set = new Map();
			this.children.set(parentId, set);
		}
		set.set(childId, child);
	}

	detach(child: SessionKey | string): void {
		const childId = typeof child === "string" ? child : sessionKeyId(child);
		const edge = this.edges.get(childId);
		if (!edge) return;
		this.edges.delete(childId);
		const parentId = sessionKeyId(edge.parent);
		const set = this.children.get(parentId);
		if (set) {
			set.delete(childId);
			if (set.size === 0) this.children.delete(parentId);
		}
	}

	parentOf(key: SessionKey): SessionKey | undefined {
		return this.edges.get(sessionKeyId(key))?.parent;
	}

	depthOf(key: SessionKey): number {
		const id = sessionKeyId(key);
		const edge = this.edges.get(id);
		if (!edge) return 0;
		let d = 0;
		let cursor: string | undefined = id;
		const seen = new Set<string>();
		while (cursor && d <= MAX_DEPTH) {
			if (seen.has(cursor)) return edge.depth;
			seen.add(cursor);
			const next = this.edges.get(cursor);
			if (!next) break;
			d++;
			cursor = sessionKeyId(next.parent);
		}
		return d || edge.depth;
	}

	childCount(key: SessionKey): number {
		return this.children.get(sessionKeyId(key))?.size ?? 0;
	}

	childrenOf(key: SessionKey): SessionKey[] {
		return Array.from(this.children.get(sessionKeyId(key))?.values() ?? []);
	}

	clear(): void {
		this.edges.clear();
		this.children.clear();
	}

	size(): number {
		return this.edges.size;
	}

	private wouldCycle(parentId: string, childId: string): boolean {
		let cursor: string | undefined = parentId;
		const seen = new Set<string>();
		let steps = 0;
		while (cursor && steps++ < MAX_DEPTH) {
			if (cursor === childId) return true;
			if (seen.has(cursor)) return true;
			seen.add(cursor);
			const edge = this.edges.get(cursor);
			cursor = edge ? sessionKeyId(edge.parent) : undefined;
		}
		return false;
	}
}

export interface Rect {
	top: number;
	bottom: number;
}

export interface Viewport {
	top: number;
	bottom: number;
}

export type VisibilityChange = "enter" | "leave" | null;

function intersects(box: Rect, vp: Viewport): boolean {
	return box.top < vp.bottom && box.bottom > vp.top;
}

export function visibilityDecision(args: {
	box: Rect;
	mounted: boolean;
	always: boolean;
	mountViewport: Viewport;
	unmountViewport: Viewport;
}): VisibilityChange {
	if (args.always) return null;
	if (args.mounted) return intersects(args.box, args.unmountViewport) ? null : "leave";
	return intersects(args.box, args.mountViewport) ? "enter" : null;
}

export function applyVisibilityDelta(
	prev: ReadonlySet<string>,
	show: readonly string[],
	hide: readonly string[],
): Set<string> {
	if (show.length === 0 && hide.length === 0) return prev as Set<string>;
	let changed = false;
	const next = new Set(prev);
	for (const id of show) {
		if (next.delete(id)) changed = true;
	}
	for (const id of hide) {
		if (!next.has(id)) {
			next.add(id);
			changed = true;
		}
	}
	return changed ? next : (prev as Set<string>);
}

export function pickAlways(
	msgs: readonly { id: string; role: string; customType?: string }[],
	heights: ReadonlyMap<string, number>,
	budget: number,
): Set<string> {
	const out = new Set<string>();
	let acc = 0;
	for (let i = msgs.length - 1; i >= 0; i--) {
		if (i < msgs.length - 1 && acc >= budget) break;
		const m = msgs[i];
		out.add(m.id);
		acc += heights.get(m.id) ?? estimateMessageHeight(m.role, m.customType);
	}
	return out;
}

export function estimateMessageHeight(role: string, customType?: string): number {
	switch (role) {
		case "user":
			return 72;
		case "assistant":
			return 280;
		case "toolResult":
			return 8;
		case "custom":
			return customType === "file" ? 96 : 72;
		default:
			return 60;
	}
}

export interface HeightEntry {
	h: number;
	len: number;
}

export function estimateContentHeight(blocks: number, chars: number): number {
	return 48 + blocks * 24 + Math.round(chars / 12);
}

const FP_KEYS = ["text", "thinking", "argumentsText", "output", "command"] as const;

interface FingerprintBlock {
	type?: string;
	text?: string;
	thinking?: string;
	argumentsText?: string;
	output?: string;
	command?: string;
}

export function contentFingerprint(m: { content: readonly FingerprintBlock[] }): number {
	let n = 0;
	for (const b of m.content) {
		if (b.type === "image") n += 1;
		for (const k of FP_KEYS) {
			const v = b[k];
			if (typeof v === "string") n += v.length;
		}
	}
	return n;
}

export function getPlaceholderHeight(
	id: string,
	fingerprint: number,
	cache: ReadonlyMap<string, HeightEntry>,
	estimate: number,
): number {
	const e = cache.get(id);
	return e && e.len === fingerprint ? e.h : estimate;
}

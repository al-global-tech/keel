import { useEffect, useRef, useState } from "react";

export const OVERLAY_STACK_BASE = 100000;

export const OVERLAY_STACK_STEP = 10;

export const OVERLAY_STACK_MAX = 100040;

const order: object[] = [];
const listeners = new Set<() => void>();

function notify(): void {
	for (const listener of listeners) listener();
}

export function overlayZIndexAt(depth: number): number {
	const safeDepth = Number.isFinite(depth) ? Math.max(0, Math.floor(depth)) : 0;
	return Math.min(OVERLAY_STACK_MAX, OVERLAY_STACK_BASE + safeDepth * OVERLAY_STACK_STEP);
}

function depthOf(token: object): number {
	const index = order.indexOf(token);
	return index < 0 ? order.length : index;
}

export function acquireOverlaySlot(token: object): () => void {
	if (!order.includes(token)) {
		order.push(token);
		notify();
	}
	let released = false;
	return () => {
		if (released) return;
		released = true;
		const index = order.indexOf(token);
		if (index < 0) return;
		order.splice(index, 1);
		notify();
	};
}

export function overlayStackSize(): number {
	return order.length;
}

export function resetOverlayStack(): void {
	order.length = 0;
	notify();
}

export function useOverlayZIndex(active = true): number {
	const token = useRef<object>({});
	const [zIndex, setZIndex] = useState(() => overlayZIndexAt(order.length));

	useEffect(() => {
		if (!active) return;
		const self = token.current;
		const sync = () => setZIndex(overlayZIndexAt(depthOf(self)));
		const release = acquireOverlaySlot(self);
		sync();
		listeners.add(sync);
		return () => {
			listeners.delete(sync);
			release();
		};
	}, [active]);

	return zIndex;
}

import { lockAxis } from "./swipe-drawer";

export const WORKSPACE_SWIPE_COMMIT_PX = 64;
export const WORKSPACE_SWIPE_FLICK_PX = 40;
export const WORKSPACE_SWIPE_FLICK_MS = 300;

export interface WorkspaceSwipeRelease {
	dx: number;
	dy: number;
	durationMs: number;
}

export function workspaceSwipeDelta(input: WorkspaceSwipeRelease): -1 | 0 | 1 {
	if (lockAxis(input.dx, input.dy) !== "horizontal") return 0;
	const distance = Math.abs(input.dx);
	const flick = input.durationMs <= WORKSPACE_SWIPE_FLICK_MS && distance >= WORKSPACE_SWIPE_FLICK_PX;
	if (!flick && distance < WORKSPACE_SWIPE_COMMIT_PX) return 0;
	return input.dx < 0 ? 1 : -1;
}

export function isHorizontallyScrollable(el: Element | null): boolean {
	for (let node = el; node; node = node.parentElement) {
		if (!(node instanceof HTMLElement)) continue;
		if (node.scrollWidth <= node.clientWidth + 4) continue;
		const overflowX = getComputedStyle(node).overflowX;
		if (overflowX === "auto" || overflowX === "scroll") return true;
	}
	return false;
}

export function cycleItem<T>(items: readonly T[], currentIndex: number, delta: number): T | null {
	if (items.length === 0) return null;
	if (currentIndex < 0) return items[0] ?? null;
	return items[(((currentIndex + delta) % items.length) + items.length) % items.length] ?? null;
}

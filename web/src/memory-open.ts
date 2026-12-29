type MemoryOpenListener = (path: string) => void;

const listeners = new Set<MemoryOpenListener>();

function normalizeTarget(path: string | undefined): string {
	return String(path ?? "")
		.trim()
		.replace(/\\/g, "/")
		.replace(/^\/+|\/+$/g, "");
}

export function requestMemoryOpen(path = ""): void {
	const target = normalizeTarget(path);

	for (const listener of Array.from(listeners)) listener(target);
}

export function subscribeMemoryOpenRequest(listener: MemoryOpenListener): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

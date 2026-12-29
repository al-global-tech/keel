type ComposerResizeSink = () => void;

let activeSink: ComposerResizeSink | null = null;

export function registerTranscriptViewportSink(fn: ComposerResizeSink): () => void {
	activeSink = fn;
	return () => {
		if (activeSink === fn) activeSink = null;
	};
}

export function noteComposerResize(): void {
	activeSink?.();
}

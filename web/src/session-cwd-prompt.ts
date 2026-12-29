import { useSyncExternalStore } from "react";

export interface SessionCwdPrompt {

	path: string;
}

let prompt: SessionCwdPrompt | null = null;
const listeners = new Set<() => void>();

function notify(): void {
	for (const listener of listeners) {
		try {
			listener();
		} catch {}
	}
}

export function requestSessionCwdPrompt(input: SessionCwdPrompt): void {
	if (prompt && prompt.path === input.path) return;
	prompt = { path: input.path };
	notify();
}

export function clearSessionCwdPrompt(): void {
	if (!prompt) return;
	prompt = null;
	notify();
}

export function getSessionCwdPrompt(): SessionCwdPrompt | null {
	return prompt;
}

export function subscribeSessionCwdPrompt(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function useSessionCwdPrompt(): SessionCwdPrompt | null {
	return useSyncExternalStore(subscribeSessionCwdPrompt, getSessionCwdPrompt, getSessionCwdPrompt);
}

import { useSyncExternalStore } from "react";

/**
 * 「这份会话属于哪个目录？」待确认项（#1241）。
 *
 * 转录 header 读不出归属目录时，服务端**不会**把会话静默绑到当前项目：它回一帧
 * `transition_progress{ kind:"session", phase:"error", code:"session_cwd_unknown" }`，
 * 客户端据此弹目录选择器；用户选完带 `cwd` 重发 `switch_session`（服务端只在归属不明时才认它）。
 */
export interface SessionCwdPrompt {
	/** 服务端回传的转录路径（progress 帧的 `target`）。 */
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

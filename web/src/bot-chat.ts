import { appSend } from "./app-globals";

export function openBotChat(botId: string, opts?: { fresh?: boolean }): void {
	if (!botId) return;
	appSend({ type: "open_bot_chat", botId, ...(opts?.fresh ? { fresh: true } : {}) });
}

export function openBotManagement(): void {
	window.dispatchEvent(new CustomEvent("pi-web-ui:device-group-open", { detail: {} }));
}

export interface BotReferenceRequest {
	botId: string;
	name: string;
}

const EVENT = "pi-web:composer-mention";

export function referenceBotInComposer(bot: BotReferenceRequest): void {
	if (!bot?.botId || !bot.name) return;
	window.dispatchEvent(new CustomEvent<BotReferenceRequest>(EVENT, { detail: bot }));
}

export function subscribeBotReference(handler: (bot: BotReferenceRequest) => void): () => void {
	const listener = (event: Event) => {
		const detail = (event as CustomEvent<BotReferenceRequest>).detail;
		if (!detail || typeof detail.botId !== "string" || typeof detail.name !== "string") return;
		handler(detail);
	};
	window.addEventListener(EVENT, listener);
	return () => window.removeEventListener(EVENT, listener);
}

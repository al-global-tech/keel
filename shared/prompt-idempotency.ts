export class PromptIdempotencyGate {
	private readonly seen = new Map<string, Set<string>>();

	constructor(private readonly maxPerConversation = 256) {}

	claim(conversationId: string, clientId?: string): boolean {
		if (!clientId) return true;
		let bucket = this.seen.get(conversationId);
		if (bucket?.has(clientId)) return false;
		if (!bucket) {
			bucket = new Set<string>();
			this.seen.set(conversationId, bucket);
		}
		bucket.add(clientId);
		if (bucket.size > this.maxPerConversation) {
			const oldest = bucket.values().next().value;
			if (oldest !== undefined) bucket.delete(oldest);
		}
		return true;
	}

	release(conversationId: string, clientId?: string): void {
		if (!clientId) return;
		const bucket = this.seen.get(conversationId);
		if (!bucket) return;
		bucket.delete(clientId);
		if (bucket.size === 0) this.seen.delete(conversationId);
	}
}

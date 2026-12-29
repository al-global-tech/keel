export interface EditedAtMessage {
	role: string;
	timestamp?: number;
}

export function lastUserMessageAt(messages: readonly EditedAtMessage[]): number | undefined {
	let latest: number | undefined;
	for (const message of messages) {
		if (message.role !== "user") continue;
		const at = message.timestamp;
		if (typeof at !== "number" || !Number.isFinite(at) || at <= 0) continue;
		if (latest === undefined || at > latest) latest = at;
	}
	return latest;
}

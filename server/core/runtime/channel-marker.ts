export const CHANNEL_CUSTOM_TYPE = "keel/channel";
export const CHANNEL_MARKER_VERSION = 1;

const CONTROL_CHARACTERS = /[\x00-\x1f\x7f-\x9f]/;

export function normalizeChannelName(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const text = value.trim().toLowerCase();
	if (!text || text.length > 64 || CONTROL_CHARACTERS.test(text)) return undefined;
	const clean = text.replace(/[^a-z0-9_-]/g, "");
	return clean || undefined;
}

export function parseChannelMarker(data: unknown): string | undefined {
	if (typeof data === "string") return normalizeChannelName(data);
	if (!data || typeof data !== "object") return undefined;
	return normalizeChannelName((data as { channel?: unknown }).channel);
}

export function channelOfEntries(entries: readonly unknown[] | undefined): string | undefined {
	if (!Array.isArray(entries)) return undefined;
	let channel: string | undefined;
	for (const item of entries) {
		if (!item || typeof item !== "object") continue;
		const entry = item as { type?: unknown; customType?: unknown; data?: unknown };
		if (entry.type !== "custom" || entry.customType !== CHANNEL_CUSTOM_TYPE) continue;
		const parsed = parseChannelMarker(entry.data);
		if (parsed) channel = parsed;
	}
	return channel;
}

interface RestorableConversation {
	meta: { channel?: string };
}

export function restoreChannel(
	conv: RestorableConversation | undefined,
	opened: { getEntries?(): readonly unknown[] } | undefined,
): string | undefined {
	if (!conv || !opened) return undefined;
	const channel = channelOfEntries(opened.getEntries?.());
	if (!channel) return undefined;
	conv.meta.channel = channel;
	return channel;
}

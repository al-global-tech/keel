import type { InlineExtension } from "@earendil-works/pi-coding-agent";

type ContentBlock = { type?: unknown; id?: unknown; name?: unknown; text?: unknown };
type ContextMessage = {
	role?: unknown;
	content?: unknown;
	toolCallId?: unknown;
	stopReason?: unknown;
	timestamp?: unknown;
};

function isUnavailableToolCall(block: unknown, activeSet: ReadonlySet<string>): block is ContentBlock {
	if (!block || typeof block !== "object") return false;
	const b = block as ContentBlock;
	return b.type === "toolCall" && typeof b.name === "string" && !activeSet.has(b.name);
}

export function sanitizeUnavailableToolCalls<T extends ContextMessage>(
	messages: readonly T[],
	activeToolNames: readonly string[],
): T[] | undefined {
	const activeSet = new Set(activeToolNames);
	let hasUnavailable = false;
	for (const msg of messages) {
		if (msg?.role !== "assistant" || !Array.isArray(msg.content)) continue;
		if (msg.content.some((block) => isUnavailableToolCall(block, activeSet))) {
			hasUnavailable = true;
			break;
		}
	}
	if (!hasUnavailable) return undefined;

	const skippedIds = new Set<string>();
	const out: T[] = [];
	let trailingSkippedNames: string[] = [];

	for (const msg of messages) {
		if (msg?.role === "assistant" && Array.isArray(msg.content)) {
			const skippedNames: string[] = [];
			const kept: unknown[] = [];
			for (const block of msg.content) {
				if (isUnavailableToolCall(block, activeSet)) {
					if (typeof block.id === "string" && block.id) skippedIds.add(block.id);
					if (typeof block.name === "string" && !skippedNames.includes(block.name)) {
						skippedNames.push(block.name);
					}
					continue;
				}
				kept.push(block);
			}
			if (skippedNames.length === 0) {
				out.push(msg);
				trailingSkippedNames = [];
				continue;
			}
			const hasVisibleOrTool = kept.some((b) => {
				if (!b || typeof b !== "object") return false;
				const t = (b as ContentBlock).type;
				return t === "text" || t === "toolCall";
			});
			if (!hasVisibleOrTool) {
				kept.push({
					type: "text",
					text: `[Skipped unavailable tool call: ${skippedNames.join(", ")}]`,
				});
			}
			const hasRemainingToolCall = kept.some(
				(b) => b && typeof b === "object" && (b as ContentBlock).type === "toolCall",
			);
			const nextAssistant: T = {
				...msg,
				content: kept,
				...(!hasRemainingToolCall && msg.stopReason === "toolUse" ? { stopReason: "stop" } : {}),
			};
			out.push(nextAssistant);
			trailingSkippedNames = skippedNames;
			continue;
		}

		if (msg?.role === "toolResult" && typeof msg.toolCallId === "string" && skippedIds.has(msg.toolCallId)) {
			continue;
		}

		out.push(msg);
		if (msg?.role === "user") trailingSkippedNames = [];
	}

	if (out.length > 0 && out[out.length - 1]?.role === "assistant" && trailingSkippedNames.length > 0) {
		out.push({
			role: "user",
			content: [
				{
					type: "text",
					text: `Note: the requested tool(s) (${trailingSkippedNames.join(", ")}) are not available in this session and were skipped. Please continue and reply directly without using those tools.`,
				},
			],
			timestamp: Date.now(),
		} as T);
	}

	return out;
}

export function createSanitizeUnavailableToolsExtension(): InlineExtension {
	return {
		name: "keel-sanitize-unavailable-tools",
		hidden: true,
		factory: (pi) => {
			pi.on("context", (event) => {
				const next = sanitizeUnavailableToolCalls(event.messages, pi.getActiveTools());
				return next ? { messages: next } : undefined;
			});
		},
	};
}

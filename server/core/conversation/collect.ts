import { LIMITS, type Block, type MessageRecord } from "./types.js";

export class MessageCollector {
	private readonly items: MessageRecord[] = [];
	private lastAt = 0;

	constructor(private readonly prefix: string) {}

	push(role: MessageRecord["role"], blocks: Block[], at: number, extra?: Partial<MessageRecord>): void {
		if (blocks.length === 0) return;
		const timestamp = at > this.lastAt ? at : this.lastAt + 1;
		this.lastAt = timestamp;
		this.items.push({
			id: `${this.prefix}-${this.items.length}`,
			role,
			at: timestamp,
			blocks,
			...extra,
		});
	}

	text(role: MessageRecord["role"], text: string, at: number, extra?: Partial<MessageRecord>): void {
		if (!text) return;
		this.push(role, [{ type: "text", text }], at, extra);
	}

	toolResult(callId: string, output: string, isError: boolean, at: number): void {
		if (!callId) return;
		const blocks: Block[] = [{ type: "toolResult", callId, ...(isError ? { isError: true } : {}) }];
		if (output) blocks.push({ type: "text", text: output });
		this.push("tool", blocks, at, { toolCallId: callId });
	}

	toArray(): MessageRecord[] {
		return this.items.slice(-LIMITS.messages);
	}
}

export function messageText(message: MessageRecord): string {
	for (const block of message.blocks) {
		if (block.type === "text" && typeof (block as { text?: unknown }).text === "string") {
			return (block as { text: string }).text;
		}
	}
	return "";
}

import type { PluginRunEvent } from "./contracts/plugin.js";

export interface PluginRunOutcome {
	stopReason?: string;
	errorMessage?: string;
	isError?: boolean;
}

export function lastAssistantOutcome(
	messages: readonly unknown[] | undefined,
	options?: { aborted?: boolean },
): PluginRunOutcome {
	const list = Array.isArray(messages) ? messages : [];
	for (let i = list.length - 1; i >= 0; i--) {
		const m = list[i] as { role?: unknown; author?: unknown; stopReason?: unknown; errorMessage?: unknown } | undefined;
		if (!m || (m.role !== "assistant" && m.author !== "assistant")) continue;
		const stopReason = typeof m.stopReason === "string" && m.stopReason ? m.stopReason : undefined;
		const errorMessage =
			typeof m.errorMessage === "string" && m.errorMessage.trim() ? m.errorMessage.trim() : undefined;
		const failed = stopReason === "error" || Boolean(errorMessage);
		const outcome: PluginRunOutcome = {
			...(stopReason ? { stopReason } : {}),
			...(errorMessage ? { errorMessage } : {}),
			...(failed ? { isError: true } : {}),
		};

		if (!stopReason && !errorMessage) return options?.aborted ? { stopReason: "aborted" } : {};
		return outcome;
	}
	return options?.aborted ? { stopReason: "aborted" } : {};
}

export function lastAssistantText(messages: readonly unknown[] | undefined): string {
	const list = Array.isArray(messages) ? messages : [];
	for (let i = list.length - 1; i >= 0; i--) {
		const m = list[i] as { role?: unknown; author?: unknown; content?: unknown; stopReason?: unknown } | undefined;
		if (!m || (m.role !== "assistant" && m.author !== "assistant")) continue;
		if (m.stopReason === "toolUse") return "";
		const content = m.content;
		if (typeof content === "string") return content.trim();
		if (!Array.isArray(content)) return "";
		const hasToolCall = content.some((block) => {
			if (!block || typeof block !== "object") return false;
			const t = (block as { type?: unknown }).type;
			return t === "toolCall" || t === "tool_use" || t === "function_call";
		});
		if (hasToolCall) return "";
		return content
			.map((block) => {
				if (typeof block === "string") return block;
				if (!block || typeof block !== "object") return "";
				const b = block as { type?: unknown; text?: unknown };
				return b.type === "text" ? String(b.text ?? "") : "";
			})
			.filter(Boolean)
			.join("\n")
			.trim();
	}
	return "";
}

export interface PluginTurnIdentity {
	conversationId: string;
	clientId?: string;
	sessionId?: string;
	sessionFile?: string;
}

export class PluginTurnTimer {
	private startedAt: number | null = null;
	private active = false;

	constructor(
		private readonly emit: (event: PluginRunEvent) => void,
		private readonly identity: PluginTurnIdentity,
	) {}

	get isActive(): boolean {
		return this.active;
	}

	setSessionId(sessionId?: string): void {
		this.identity.sessionId = sessionId;
	}

	start(at = Date.now()): void {
		this.active = true;
		this.startedAt = at;
		this.emit({ ...this.identity, type: "turn_start", at });
	}

	first(at = Date.now()): void {
		if (!this.active || this.startedAt === null) return;
		const startedAt = this.startedAt;
		this.startedAt = null;
		this.emit({
			...this.identity,
			type: "turn_first_token",
			at,
			durationMs: Math.max(1, at - startedAt),
		});
	}

	end(at = Date.now()): void {
		if (!this.active) return;
		this.active = false;
		this.startedAt = null;
		this.emit({ ...this.identity, type: "turn_end", at });
	}

	clear(): void {
		this.active = false;
		this.startedAt = null;
	}
}

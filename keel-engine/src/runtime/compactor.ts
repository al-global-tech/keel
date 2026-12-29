import type { PluginDef } from "../kernel/types.js";
import type { CoreMessage, ModelInfo, ModelRef, ModelTransport } from "../transport/types.js";

export interface CompactionInput {
	readonly messages: readonly CoreMessage[];
	readonly model: ModelRef;
	readonly transport: ModelTransport;
	readonly signal: AbortSignal;
	readonly customInstructions?: string;

	readonly sessionId?: string;
}

export interface CompactionOutput {
	readonly summary: string;

	readonly keptMessages: readonly CoreMessage[];

	readonly keptCount: number;
}

export interface Compactor {
	shouldCompact(messages: readonly CoreMessage[], model?: ModelInfo, softCapTokens?: number): boolean;
	compact(input: CompactionInput): Promise<CompactionOutput>;
}

export interface DefaultCompactorOptions {

	readonly keepRecent?: number;

	readonly softCapRatio?: number;
}

export function estimateTokens(messages: readonly CoreMessage[]): number {
	let chars = 0;
	for (const m of messages) {
		if (typeof m.content === "string") {
			chars += m.content.length;
		} else {
			for (const b of m.content) {
				if (b.type === "text") chars += b.text.length;
				else if (b.type === "thinking") chars += b.thinking.length;
				else if (b.type === "tool_call") chars += b.name.length + JSON.stringify(b.args).length;
			}
		}
	}
	return Math.ceil(chars / 4);
}

function formatForSummary(messages: readonly CoreMessage[]): string {
	const lines: string[] = [];
	for (const m of messages) {
		if (m.role === "user") {
			const text =
				typeof m.content === "string"
					? m.content
					: m.content
							.filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text")
							.map((b) => b.text)
							.join("\n");
			lines.push(`User: ${text}`);
		} else if (m.role === "assistant") {
			const text = m.content
				.map((b) => (b.type === "text" ? b.text : b.type === "tool_call" ? `[tool_call:${b.name}]` : ""))
				.filter(Boolean)
				.join(" ");
			lines.push(`Assistant: ${text}`);
		} else if (m.role === "tool_result") {
			const text = m.content
				.filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text")
				.map((b) => b.text)
				.join("\n");
			lines.push(`Tool(${m.toolName}): ${text}`);
		}
	}
	return lines.join("\n");
}

function findSafeKeepStart(messages: readonly CoreMessage[], keepRecent: number): number {
	if (messages.length <= keepRecent) return 0;
	let start = messages.length - keepRecent;
	while (start > 0 && messages[start]!.role === "tool_result") {
		start--;
	}
	return start;
}

export class DefaultCompactor implements Compactor {
	private readonly keepRecent: number;
	private readonly softCapRatio: number;

	constructor(options: DefaultCompactorOptions = {}) {
		this.keepRecent = options.keepRecent ?? 4;
		this.softCapRatio = options.softCapRatio ?? 0.8;
	}

	shouldCompact(messages: readonly CoreMessage[], model?: ModelInfo, softCapTokens?: number): boolean {
		const est = estimateTokens(messages);
		if (typeof softCapTokens === "number" && softCapTokens > 0 && est >= softCapTokens) {
			return true;
		}
		if (!model || model.contextWindow <= 0) return false;
		return est >= Math.floor(model.contextWindow * this.softCapRatio);
	}

	async compact(input: CompactionInput): Promise<CompactionOutput> {
		const keepStart = findSafeKeepStart(input.messages, this.keepRecent);
		const older = keepStart > 0 ? input.messages.slice(0, keepStart) : input.messages;
		const kept = keepStart > 0 ? input.messages.slice(keepStart) : [];

		const prompt = [
			"Summarize the earlier conversation concisely for continuing the task.",
			"Preserve key decisions, file paths, constraints, errors, and unresolved items.",
			...(input.customInstructions?.trim() ? ["", `Additional instructions: ${input.customInstructions.trim()}`] : []),
			"",
			formatForSummary(older),
		].join("\n");

		let summary = "";
		for await (const chunk of input.transport.stream({
			model: input.model,
			systemPrompt: "You are a concise conversation compactor. Output plain summary text only.",
			messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
			tools: [],
			signal: input.signal,
			...(input.sessionId ? { sessionId: input.sessionId } : {}),
		})) {
			if (chunk.type === "text_delta") {
				summary += chunk.delta;
			} else if (chunk.type === "done") {
				if (chunk.message.stopReason === "error" || chunk.message.stopReason === "aborted") {
					throw new Error(`Compaction failed (${chunk.message.stopReason}): ${chunk.message.errorMessage ?? ""}`);
				}
				if (!summary.trim()) {
					summary = chunk.message.content
						.filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text")
						.map((b) => b.text)
						.join("\n");
				}
			}
		}

		const finalSummary = summary.trim() || "(empty summary)";
		return {
			summary: finalSummary,
			keptMessages: kept,
			keptCount: kept.length,
		};
	}
}

export function createCompactorPlugin(options?: DefaultCompactorOptions): PluginDef {
	return {
		id: "core-compactor",
		description: "Replaceable conversation context compactor service",
		provides: ["compactor"],
		apply(ctx) {
			ctx.provide("compactor", new DefaultCompactor(options));
		},
	};
}

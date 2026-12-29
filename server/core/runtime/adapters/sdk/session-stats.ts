import { estimateTokens } from "@earendil-works/pi-coding-agent";
import type { ContextCategory, ContextCategoryUsage, UiState } from "../../../../../shared/protocol.js";
import { contextUsagePercent } from "../../context-usage-percent.js";
import { resolveSoftCapOverride } from "../../soft-cap-match.js";

type SessionStatsValue = {
	totalMessages?: unknown;
	tokens?: { input?: unknown; output?: unknown; cacheRead?: unknown; cacheWrite?: unknown; total?: unknown };
	cost?: unknown;
	contextUsage?: { tokens?: unknown; contextWindow?: unknown; percent?: unknown } | null;
};

interface SessionStatsSource {
	getSessionStats?(): SessionStatsValue;

	readonly systemPrompt?: unknown;

	readonly resourceLoader?: {
		getAgentsFiles?(): { agentsFiles?: Array<{ path?: unknown; content?: unknown }> } | undefined;
	};
	getAllTools?(): Array<{ name?: unknown; description?: unknown; parameters?: unknown }>;
	getActiveToolNames?(): readonly string[] | undefined;
	readonly messages?: readonly unknown[];
}

type Weights = Record<ContextCategory, number>;

const CATEGORIES: readonly ContextCategory[] = [
	"systemPrompt",
	"memoryFiles",
	"tools",
	"skills",
	"toolResults",
	"messages",
	"other",
];

function emptyWeights(): Weights {
	return { systemPrompt: 0, memoryFiles: 0, tools: 0, skills: 0, toolResults: 0, messages: 0, other: 0 };
}

function rawStats(source: SessionStatsSource): SessionStatsValue | undefined {
	try {
		return source.getSessionStats?.();
	} catch {
		return undefined;
	}
}

function tolerantStats(messages: readonly unknown[] | undefined): SessionStatsValue {
	const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
	let cost = 0;
	let totalMessages = 0;
	for (const value of messages ?? []) {
		if (!value || typeof value !== "object") continue;
		totalMessages += 1;
		const usage = (value as { usage?: unknown }).usage;
		if (!usage || typeof usage !== "object") continue;
		const u = usage as {
			input?: unknown;
			output?: unknown;
			cacheRead?: unknown;
			cacheWrite?: unknown;
			cost?: { total?: unknown };
		};
		const input = count(u.input);
		const output = count(u.output);
		const cacheRead = count(u.cacheRead);
		const cacheWrite = count(u.cacheWrite);
		tokens.input += input;
		tokens.output += output;
		tokens.cacheRead += cacheRead;
		tokens.cacheWrite += cacheWrite;
		tokens.total += input + output + cacheRead + cacheWrite;
		cost += typeof u.cost?.total === "number" && Number.isFinite(u.cost.total) ? u.cost.total : 0;
	}
	return { totalMessages, tokens, cost };
}

function count(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function maybeCount(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;
}

function add(weights: Weights, category: ContextCategory, tokens: number): void {
	if (Number.isFinite(tokens) && tokens > 0) weights[category] += tokens;
}

function textTokens(text: unknown): number {
	if (typeof text !== "string" || text.length === 0) return 0;
	return estimateTokens({ role: "user", content: text, timestamp: 0 } as never);
}

function messageTokens(message: unknown, content: unknown): number {
	return estimateTokens({ ...(message as Record<string, unknown>), content } as never);
}

function baseWeights(session: SessionStatsSource): Weights {
	const weights = emptyWeights();
	let systemPrompt = "";
	let agentsFiles: Array<{ content?: unknown }> = [];
	try {
		if (typeof session.systemPrompt === "string") systemPrompt = session.systemPrompt;
		const files = session.resourceLoader?.getAgentsFiles?.()?.agentsFiles;
		if (Array.isArray(files)) agentsFiles = files;
	} catch {

	}
	for (const file of agentsFiles) add(weights, "memoryFiles", textTokens(file?.content));
	add(weights, "systemPrompt", Math.max(0, textTokens(systemPrompt) - weights.memoryFiles));
	try {
		const active = session.getActiveToolNames?.();
		const names = Array.isArray(active) && active.length > 0 ? new Set(active) : undefined;
		for (const tool of session.getAllTools?.() ?? []) {
			if (names && typeof tool?.name === "string" && !names.has(tool.name)) continue;
			add(
				weights,
				"tools",
				textTokens(JSON.stringify({ name: tool?.name, description: tool?.description, parameters: tool?.parameters })),
			);
		}
	} catch {

	}
	return weights;
}

function messageWeights(messages: readonly unknown[]): Weights {
	const weights = emptyWeights();
	for (const value of messages) {
		if (!value || typeof value !== "object") continue;
		const message = value as { role?: unknown; content?: unknown; toolName?: unknown };
		try {
			if (message.role === "system") continue;
			if (message.role === "toolResult") {
				add(weights, message.toolName === "skill" ? "skills" : "toolResults", estimateTokens(message as never));
				continue;
			}
			if (message.role === "assistant" && Array.isArray(message.content)) {
				const blocks = message.content as Array<{ type?: unknown }>;
				const calls = blocks.filter((block) => block?.type === "toolCall");
				const prose = blocks.filter((block) => block?.type !== "toolCall");
				if (calls.length > 0) add(weights, "toolResults", messageTokens(message, calls));
				if (prose.length > 0) add(weights, "messages", messageTokens(message, prose));
				continue;
			}
			add(weights, message.role === "user" ? "messages" : "other", estimateTokens(message as never));
		} catch {

		}
	}
	return weights;
}

function reconcile(weights: Weights, usedTokens: number): ContextCategoryUsage[] | undefined {
	const total = Math.max(0, Math.round(usedTokens));
	if (total <= 0) return undefined;
	const entries = CATEGORIES.map((category) => ({ category, tokens: Math.max(0, weights[category]) }));
	const sum = entries.reduce((n, row) => n + row.tokens, 0);
	if (sum < total) entries.find((row) => row.category === "other")!.tokens += total - sum;
	const scale = sum > total ? total / sum : 1;
	let assigned = 0;
	const rows = entries.map((row) => {
		const previous = assigned;
		assigned += row.tokens * scale;
		return { category: row.category, tokens: Math.round(assigned) - Math.round(previous) };
	});
	return rows.filter((row) => row.tokens > 0);
}

export function statsOfSession(
	session: unknown,
	softCapSettings?: { softCapTokens?: number; softCapByModel?: Record<string, number> },
): UiState["stats"] | undefined {
	const source = session as SessionStatsSource | undefined;
	if (!source) return undefined;
	const stats = rawStats(source) ?? tolerantStats(source.messages);
	const tokens = stats.tokens ?? {};
	const contextUsage = stats.contextUsage;
	let contextTokens = maybeCount(contextUsage?.tokens);
	const weights = baseWeights(source);
	const inMessages = messageWeights(source.messages ?? []);
	for (const category of CATEGORIES) weights[category] += inMessages[category];
	let estimated = false;
	if (contextTokens === null || contextTokens === 0) {

		const estimate = CATEGORIES.reduce((sum, category) => sum + weights[category], 0);
		if (estimate > 0) {
			contextTokens = estimate;
			estimated = true;
		}
	}
	const categories = contextTokens === null ? undefined : reconcile(weights, contextTokens);
	const contextWindow = count(contextUsage?.contextWindow);

	const givenPercent =
		typeof contextUsage?.percent === "number" && Number.isFinite(contextUsage.percent) && !estimated
			? contextUsage.percent
			: null;
	const percent = givenPercent ?? contextUsagePercent(contextTokens, contextWindow);
	let softCapField: { softCap: number | null } | undefined;
	if (softCapSettings) {
		const m = (source as { model?: { provider?: unknown; id?: unknown } }).model;
		const modelId =
			m && typeof m.provider === "string" && typeof m.id === "string" ? `${m.provider}/${m.id}` : undefined;
		const per = resolveSoftCapOverride(softCapSettings.softCapByModel, modelId);
		const globalCap = softCapSettings.softCapTokens ?? 0;
		const cap = per ?? (globalCap > 0 ? globalCap : 0);
		softCapField = { softCap: cap > 0 ? cap : null };
	}
	return {
		totalMessages: count(stats.totalMessages),
		tokens: {
			input: count(tokens.input),
			output: count(tokens.output),
			cacheRead: count(tokens.cacheRead),
			cacheWrite: count(tokens.cacheWrite),
			total: count(tokens.total),
		},
		cost: typeof stats.cost === "number" && Number.isFinite(stats.cost) ? stats.cost : 0,
		contextUsage: {
			tokens: contextTokens,
			contextWindow,
			percent,
			...softCapField,
			...(estimated ? { estimated: true } : {}),
			...(categories && categories.length > 0 ? { categories } : {}),
		},
	};
}

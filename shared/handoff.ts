import type { UiMessage } from "./protocol.js";

export interface HandoffTurn {
	readonly role: "user" | "assistant";
	readonly text: string;
}

export interface HandoffBrief {
	readonly from: { readonly conversationId: string; readonly engine: string; readonly title: string };
	readonly goal: string;
	readonly done: readonly string[];
	readonly inProgress?: string;
	readonly nextSteps: readonly string[];
	readonly files: readonly string[];
	readonly decisions: readonly string[];
	readonly recentTurns: readonly HandoffTurn[];

	readonly summary?: string;
}

export interface HandoffBriefInput {
	readonly conversation: {
		readonly id: string;
		readonly title: string;
		readonly engine: string;
		readonly messages: readonly UiMessage[];
	};

	readonly planSteps?: readonly {
		readonly text: string;
		readonly status: "pending" | "in_progress" | "done" | "failed";
	}[];

	readonly recentTurnLimit?: number;

	readonly maxTurnChars?: number;

	readonly summary?: string;
}

const DEFAULT_RECENT_TURNS = 6;
const DEFAULT_MAX_TURN_CHARS = 600;

export function messageText(message: UiMessage): string {
	const parts: string[] = [];
	for (const block of message.content) {
		if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
	}
	return parts.join("\n").trim();
}

const clipText = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

function goalOf(messages: readonly UiMessage[]): string {
	for (const message of messages) {
		if (message.role !== "user") continue;
		const text = messageText(message);
		if (text) return text;
	}
	return "";
}

export function touchedFiles(messages: readonly UiMessage[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const message of messages) {
		for (const block of message.content) {
			if (block.type !== "toolCall") continue;
			const raw = typeof block.argumentsText === "string" ? block.argumentsText : "";
			for (const match of raw.matchAll(/"(?:path|file|filename|target)"\s*:\s*"([^"]+)"/g)) {
				const path = match[1]?.trim();
				if (!path || seen.has(path)) continue;
				seen.add(path);
				out.push(path);
			}
		}
	}
	return out.slice(0, 20);
}

export function decisionsFrom(messages: readonly UiMessage[]): string[] {
	const patterns = [/\b(?:don't|do not|never|only|must)\b/i, /(?:不要|别|只用|只能|必须|禁止)/];
	const out: string[] = [];
	for (const message of messages) {
		if (message.role !== "user") continue;
		for (const sentence of messageText(message).split(/[。！？\n]|\.\s+/)) {
			const text = sentence.trim();
			if (text.length < 4 || text.length > 200) continue;
			if (!patterns.some((pattern) => pattern.test(text))) continue;
			if (!out.includes(text)) out.push(text);
			if (out.length >= 5) return out;
		}
	}
	return out;
}

export function buildHandoffBrief(input: HandoffBriefInput): HandoffBrief {
	const messages = input.conversation.messages;
	const steps = input.planSteps ?? [];
	const recentLimit = Math.max(1, input.recentTurnLimit ?? DEFAULT_RECENT_TURNS);
	const maxChars = Math.max(80, input.maxTurnChars ?? DEFAULT_MAX_TURN_CHARS);

	const recentTurns: HandoffTurn[] = messages
		.filter((message) => message.role === "user" || message.role === "assistant")
		.slice(-recentLimit)
		.flatMap((message) => {
			const text = messageText(message);
			if (!text) return [];
			const clipped = text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
			return [{ role: message.role === "user" ? ("user" as const) : ("assistant" as const), text: clipped }];
		});

	const done = steps.filter((step) => step.status === "done").map((step) => step.text);
	const pending = steps
		.filter((step) => step.status === "in_progress" || step.status === "pending")
		.map((step) => step.text);

	return {
		from: {
			conversationId: input.conversation.id,
			engine: input.conversation.engine,
			title: input.conversation.title,
		},

		goal: clipText(goalOf(messages), 400),
		done,
		...(pending[0] ? { inProgress: pending[0] } : {}),
		nextSteps: pending,
		files: touchedFiles(messages),
		decisions: decisionsFrom(messages),
		recentTurns,
		...(input.summary?.trim() ? { summary: input.summary.trim() } : {}),
	};
}

export function renderHandoffPrompt(brief: HandoffBrief, lang: "zh" | "en" = "zh"): string {
	const zh = lang === "zh";
	const lines: string[] = [];
	lines.push(
		zh
			? `你在接续一个在 **${brief.from.engine}** 引擎里开始的任务（原对话：「${brief.from.title}」）。历史没有被逐条搬过来，下面是交接简报——够你接着干，但**不要要求我重复背景**。`
			: `You are continuing a task that started in the **${brief.from.engine}** engine (source conversation: "${brief.from.title}"). History was not transferred verbatim; this is a handoff brief — enough to continue, so **do not ask me to restate the background**.`,
	);
	if (brief.summary) lines.push("", zh ? "## 交接摘要" : "## Handoff summary", brief.summary);
	if (brief.goal) lines.push("", zh ? "## 任务目标" : "## Goal", brief.goal);
	if (brief.done.length > 0) lines.push("", zh ? "## 已完成" : "## Done", ...brief.done.map((item) => `- ${item}`));
	if (brief.nextSteps.length > 0)
		lines.push("", zh ? "## 接下来" : "## Next steps", ...brief.nextSteps.map((item) => `- ${item}`));
	else if (brief.inProgress) lines.push("", zh ? "## 正在做" : "## In progress", brief.inProgress);
	if (brief.files.length > 0)
		lines.push("", zh ? "## 涉及的文件" : "## Files touched", ...brief.files.map((file) => `- ${file}`));
	if (brief.decisions.length > 0)
		lines.push("", zh ? "## 已定约束" : "## Decisions", ...brief.decisions.map((item) => `- ${item}`));
	if (brief.recentTurns.length > 0) {
		lines.push("", zh ? "## 最近几轮" : "## Recent turns");
		for (const turn of brief.recentTurns) lines.push(`- **${turn.role}**: ${turn.text.replace(/\r?\n/g, " ⏎ ")}`);
	}
	lines.push(
		"",
		zh
			? "先一句话确认你理解的任务，然后直接从「接下来」开始动手；需要我补充信息时，只问具体缺口。"
			: "Confirm the task in one line, then start from the next steps; if you need anything, ask only for the specific gap.",
	);
	return lines.join("\n");
}

export function handoffFidelityNotice(lang: "zh" | "en" = "zh"): string {
	return lang === "zh"
		? "交接只带交接简报与最近几轮对话：工具调用结构、审批记录、图片附件不会保留——目标引擎看到的是文字。原对话保持不动，可随时回去。"
		: "Handoff carries only the brief plus the most recent turns: tool-call structure, approvals and image attachments are not preserved — the target engine sees text. The source conversation stays untouched.";
}

export function handoffDetailedCostNotice(lang: "zh" | "en" = "zh"): string {
	return lang === "zh"
		? "「先生成简报」会额外调用一次模型来总结当前任务，通常需要等待几秒。"
		: "“Generate a briefing first” makes one extra model call to summarize the task and usually takes a few seconds.";
}

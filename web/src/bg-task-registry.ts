import type { BgTaskEntry } from "./bg-task-entry";
import { isTerminalBgStatus } from "./bg-task-entry";
import { parseBgTaskList, type BgTaskItem } from "./bg-task-list";
import { BG_TASK_NOTIFICATION_TYPE, bgTaskEntriesFromDetails, bgTaskEntriesFromNotice } from "./bg-task-notification";
import type { UiMessage } from "./types";

const TEXT_FALLBACK_TOOL_NAMES: ReadonlySet<string> = new Set([
	"bg_run",
	"bg_status",
	"bg_logs",
	"bg_result",
	"bg_kill",
	"bg_task",
]);

export interface BgTaskCounts {
	running: number;

	finished: number;
}

function messageText(message: UiMessage): string {
	let out = "";
	for (const block of message.content) {
		if (block.type === "text" && typeof block.text === "string") out += `${out ? "\n" : ""}${block.text}`;
	}
	return out;
}

export function bgTaskEntriesFromText(text: string): BgTaskEntry[] {
	return parseBgTaskList(text).map((item: BgTaskItem) => ({
		id: item.id,
		name: item.name || item.id,
		status: item.status,
		outputPath: item.outputPath,
		...(item.exitCode === undefined ? {} : { exitCode: item.exitCode }),
	}));
}

export function bgTaskEntriesFromToolResult(input: {
	toolName?: string;
	details?: unknown;
	text?: string;
}): BgTaskEntry[] {
	const byShape = bgTaskEntriesFromDetails(input.details);
	if (byShape.length > 0) return byShape;
	if (!input.toolName || !TEXT_FALLBACK_TOOL_NAMES.has(input.toolName)) return [];
	return bgTaskEntriesFromText(input.text ?? "");
}

export function bgTaskEntriesFromMessage(message: UiMessage): BgTaskEntry[] {
	if (message.role === "custom") {
		if (message.customType !== BG_TASK_NOTIFICATION_TYPE) return [];
		return bgTaskEntriesFromNotice(messageText(message), message.details);
	}
	if (message.role !== "toolResult") return [];
	return bgTaskEntriesFromToolResult({
		toolName: message.toolName,
		details: message.details,
		text: messageText(message),
	});
}

function orderKey(entry: BgTaskEntry): number {
	return entry.endedAt ?? entry.startedAt ?? 0;
}

function mergeBgTaskEntry(prev: BgTaskEntry, next: BgTaskEntry): BgTaskEntry {
	const name = next.name && next.name !== next.id ? next.name : prev.name || next.name;
	const outputPath = next.outputPath || prev.outputPath;
	const command = next.command && next.command !== next.id ? next.command : (prev.command ?? next.command);
	const taskId = next.taskId ?? prev.taskId;
	const startedAt = next.startedAt ?? prev.startedAt;
	return {
		...next,
		name,
		outputPath,
		...(taskId ? { taskId } : {}),
		...(command ? { command } : {}),
		...(startedAt === undefined ? {} : { startedAt }),
	};
}

export function collectBgTasks(
	messages: readonly UiMessage[] | undefined,
	cleared: ReadonlySet<string> = new Set(),
): BgTaskEntry[] {
	if (!messages || messages.length === 0) return [];
	const byId = new Map<string, BgTaskEntry>();
	for (const message of messages) {
		for (const entry of bgTaskEntriesFromMessage(message)) {
			const prev = byId.get(entry.id);
			byId.set(entry.id, prev ? mergeBgTaskEntry(prev, entry) : entry);
		}
	}
	const out: BgTaskEntry[] = [];
	for (const entry of byId.values()) {
		if (isTerminalBgStatus(entry.status) && cleared.has(entry.id)) continue;
		out.push(entry);
	}
	out.sort((a, b) => {
		const ar = a.status === "running" ? 0 : 1;
		const br = b.status === "running" ? 0 : 1;
		if (ar !== br) return ar - br;
		return orderKey(b) - orderKey(a);
	});
	return out;
}

export function summarizeBgTasks(tasks: readonly BgTaskEntry[]): BgTaskCounts {
	let running = 0;
	let finished = 0;
	for (const task of tasks) {
		if (task.status === "running") running++;
		else finished++;
	}
	return { running, finished };
}

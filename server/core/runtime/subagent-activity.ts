import { pick, type ServerLang } from "./i18n.js";
import { findDanglingToolCalls } from "./dangling-tools.js";

export interface SubagentActivity {
	lastActivityAt?: number;
	currentTool?: string;
}

const MAX_ACTIVITY_TIMESTAMP_MS = 8_640_000_000_000_000;

const MAX_CURRENT_TOOL_LENGTH = 80;

function isUsableTimestamp(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= MAX_ACTIVITY_TIMESTAMP_MS;
}

function sanitizeCurrentTool(name: string): string {
	return name.replace(/\s+/g, " ").trim().slice(0, MAX_CURRENT_TOOL_LENGTH);
}

export function deriveSubagentActivity(messages: readonly unknown[], activityFloorAt?: number): SubagentActivity {
	let lastActivityAt: number | undefined;
	for (let i = messages.length - 1; i >= 0; i--) {
		const entry = messages[i];
		if (typeof entry !== "object" || entry === null) continue;
		const wrapped = (entry as { message?: unknown }).message;
		const record = (typeof wrapped === "object" && wrapped !== null && "role" in wrapped ? wrapped : entry) as Record<
			string,
			unknown
		>;
		if (isUsableTimestamp(record.timestamp)) {
			lastActivityAt = record.timestamp;
			break;
		}
	}
	if (isUsableTimestamp(activityFloorAt)) {
		lastActivityAt = Math.max(lastActivityAt ?? 0, activityFloorAt);
	}

	const dangling = findDanglingToolCalls(messages.slice());
	const lastDangling = dangling[dangling.length - 1];
	const currentTool = lastDangling ? sanitizeCurrentTool(lastDangling.toolName) : "";

	return {
		...(lastActivityAt !== undefined ? { lastActivityAt } : {}),
		...(currentTool ? { currentTool } : {}),
	};
}

export function formatSubagentRunningActivity(
	activity: SubagentActivity = {},
	lang: ServerLang,
	nowMs: number = Date.now(),
): string {
	const snapshot = activity ?? {};
	const parts: string[] = [];
	if (isUsableTimestamp(snapshot.lastActivityAt)) {
		const lastActivityIso = new Date(snapshot.lastActivityAt).toISOString();
		const idleSecs = Math.max(0, Math.floor((nowMs - snapshot.lastActivityAt) / 1000));
		parts.push(
			pick(
				lang,
				`\n最近活动：${lastActivityIso}（${idleSecs} 秒前）`,
				`\nLast activity: ${lastActivityIso} (${idleSecs}s ago)`,
				"subagents.get.running.activity",
				{ lastActivityIso, idleSecs },
			),
		);
	}
	const currentTool = snapshot.currentTool ? sanitizeCurrentTool(snapshot.currentTool) : "";
	if (currentTool) {
		parts.push(
			pick(lang, `\n当前工具：${currentTool}`, `\nCurrent tool: ${currentTool}`, "subagents.get.running.currentTool", {
				currentTool,
			}),
		);
	}
	return parts.join("");
}

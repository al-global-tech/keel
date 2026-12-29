import { BG_TASK_NOTIFICATION_TYPE } from "../../shared/protocol-background.js";
import type { BgTaskEntry } from "./bg-task-entry";
import { normalizeBgTaskStatus } from "./bg-task-list";

export { BG_TASK_NOTIFICATION_TYPE };

const OPEN_TAG = `<${BG_TASK_NOTIFICATION_TYPE}>`;

export function isBgTaskNotificationText(text: string): boolean {
	return typeof text === "string" && text.includes(OPEN_TAG);
}

function unescapeXml(value: string): string {
	return value
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&amp;/g, "&");
}

function tagValue(text: string, name: string): string {
	const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text);
	return m ? unescapeXml(m[1].trim()) : "";
}

function intValue(raw: string): number | undefined {
	if (!raw) return undefined;
	const n = Number(raw);
	return Number.isFinite(n) ? n : undefined;
}

function strValue(raw: unknown): string {
	return typeof raw === "string" ? raw.trim() : "";
}

export function parseBgTaskNotification(text: string): BgTaskEntry | null {
	if (!isBgTaskNotificationText(text)) return null;
	const id = tagValue(text, "task-id");
	if (!id) return null;
	const status = normalizeBgTaskStatus(tagValue(text, "status")) ?? "completed";
	const exitCode = intValue(tagValue(text, "exit-code"));
	const error = tagValue(text, "error");
	const summary = tagValue(text, "summary");
	const guidance = tagValue(text, "guidance");
	const name = tagValue(text, "task-name") || id;
	return {
		id,
		name,
		status,
		outputPath: tagValue(text, "output-file"),
		...(exitCode === undefined ? {} : { exitCode }),
		...(error ? { error } : {}),
		...(summary ? { summary } : {}),
		...(guidance ? { guidance } : {}),
	};
}

export function bgTaskFromJobRow(raw: unknown): BgTaskEntry | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const o = raw as Record<string, unknown>;
	const kind = strValue(o.kind);
	const taskId = strValue(o.taskId);

	const id = strValue(o.id) || taskId;
	if (!id) return null;
	if (kind && kind !== "job") return null;
	const status = normalizeBgTaskStatus(o.status) ?? "running";
	const command = strValue(o.command);
	const logPath = strValue(o.logPath);
	const name = strValue(o.name) || strValue(o.label) || command || id;
	const exitCode = typeof o.exitCode === "number" && Number.isFinite(o.exitCode) ? o.exitCode : undefined;
	const error = strValue(o.error);
	const since = typeof o.since === "number" && Number.isFinite(o.since) ? o.since : undefined;
	const endedAt = typeof o.endedAt === "number" && Number.isFinite(o.endedAt) ? o.endedAt : undefined;
	const pid = typeof o.pid === "number" && Number.isFinite(o.pid) && o.pid > 0 ? o.pid : undefined;
	return {
		id,
		...(taskId ? { taskId } : {}),
		name,
		status,
		outputPath: logPath,
		...(command ? { command } : {}),
		...(exitCode === undefined ? {} : { exitCode }),
		...(error ? { error } : {}),
		...(since === undefined ? {} : { startedAt: since }),
		...(endedAt === undefined ? {} : { endedAt }),
		...(pid === undefined ? {} : { pid }),
	};
}

export function bgTaskFromSnapshot(raw: unknown): BgTaskEntry | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const o = raw as Record<string, unknown>;
	const id = strValue(o.id);
	const status = normalizeBgTaskStatus(o.status);
	const outputPath = strValue(o.outputPath);
	const command = strValue(o.command);
	if (!id || !status || (!outputPath && !command)) return null;
	const name = strValue(o.name) || id;
	const exitCode = typeof o.exitCode === "number" && Number.isFinite(o.exitCode) ? o.exitCode : undefined;
	const error = strValue(o.error);
	const startedAt = typeof o.startTime === "number" && Number.isFinite(o.startTime) ? o.startTime : undefined;
	const endedAt = typeof o.endTime === "number" && Number.isFinite(o.endTime) ? o.endTime : undefined;
	return {
		id,
		name,
		status,
		outputPath,
		...(command ? { command } : {}),
		...(exitCode === undefined ? {} : { exitCode }),
		...(error ? { error } : {}),
		...(startedAt === undefined ? {} : { startedAt }),
		...(endedAt === undefined ? {} : { endedAt }),
	};
}

export function bgTaskEntriesFromDetails(details: unknown): BgTaskEntry[] {
	if (!details || typeof details !== "object" || Array.isArray(details)) return [];
	const o = details as Record<string, unknown>;
	const out: BgTaskEntry[] = [];
	const single = bgTaskFromJobRow(o.job);
	if (single) out.push(single);
	if (Array.isArray(o.jobs)) {
		for (const item of o.jobs) {
			const entry = bgTaskFromJobRow(item);
			if (entry) out.push(entry);
		}
	}
	const legacy = bgTaskFromSnapshot(o.task);
	if (legacy) out.push(legacy);
	if (Array.isArray(o.tasks)) {
		for (const item of o.tasks) {
			const entry = bgTaskFromSnapshot(item);
			if (entry) out.push(entry);
		}
	}
	return out;
}

function mergeNotificationText(entry: BgTaskEntry, parsed: BgTaskEntry): BgTaskEntry {
	return {
		...entry,
		...(entry.summary || !parsed.summary ? {} : { summary: parsed.summary }),
		...(entry.guidance || !parsed.guidance ? {} : { guidance: parsed.guidance }),
		...(entry.error || !parsed.error ? {} : { error: parsed.error }),
	};
}

export function bgTaskEntriesFromNotice(text: string, details: unknown): BgTaskEntry[] {
	const byShape = bgTaskEntriesFromDetails(details);
	const flat = byShape.length > 0 ? null : bgTaskFromSnapshot(details);
	const parsed = parseBgTaskNotification(text);
	const byDetails = byShape.length > 0 ? byShape : flat ? [flat] : [];
	if (!parsed) return byDetails;
	if (byDetails.length === 0) return [parsed];
	const at = byDetails.findIndex((entry) => entry.id === parsed.id);
	if (at < 0) return byDetails;
	return byDetails.map((entry, i) => (i === at ? mergeNotificationText(entry, parsed) : entry));
}

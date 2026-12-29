import { isValidTimeZone, nextCronFire, parseCronSpec } from "./plugin-schedule.js";
import { MATERIAL_LIMITS } from "./material.js";

export type SchedulerKind = "cron" | "interval";
export type SchedulerCatchUp = "skip" | "once";

export interface SchedulerTaskOrigin {
	sessionFile: string;
	toolCallId: string;
}

export interface SchedulerOccurrence {
	runId: string;

	scheduledFor: number;

	manual?: boolean;
}

export interface SchedulerTaskInput {
	target?: "conversation" | "canvas";
	graphId?: string;
	id?: string;
	name?: string;
	description?: string;
	cwd?: string;
	kind?: SchedulerKind;
	spec?: string | number;

	timezone?: string;
	prompt?: string;

	materials?: string[];
	enabled?: boolean;
	model?: string;
	thinkingLevel?: string;
	catchUp?: SchedulerCatchUp;
	conversationId?: string;
	sessionFile?: string;
	botId?: string;
	oneShot?: boolean;

	ownConversation?: boolean;

	newConversationPerRun?: boolean;

	engine?: string;
}

export interface SchedulerTask {
	origin?: SchedulerTaskOrigin;
	startedAt?: number;

	occurrence?: SchedulerOccurrence;
	target?: "conversation" | "canvas";
	graphId?: string;
	id: string;
	name: string;
	description: string;
	cwd: string;
	kind: SchedulerKind;
	spec: string;
	timezone?: string;
	prompt: string;

	materials?: string[];
	enabled: boolean;
	model: string;
	thinkingLevel: string;
	catchUp: SchedulerCatchUp;
	conversationId: string;
	sessionFile: string;
	botId?: string;
	oneShot: boolean;
	ownConversation: boolean;
	newConversationPerRun: boolean;
	engine: string;
	createdAt: number;
	updatedAt: number;
}

export interface SchedulerRunRecord {
	target?: "conversation" | "canvas";
	graphId?: string;
	runId?: string;

	scheduledFor?: number;
	at: number;
	ok: boolean;

	accepted?: boolean;
	durationMs: number;
	conversationId?: string;

	sessionFile?: string;
	error?: string;
	manual?: boolean;
}

export interface SchedulerTaskView extends SchedulerTask {
	nextFire: number | null;
	lastRun: SchedulerRunRecord | null;
	history: SchedulerRunRecord[];
	running: boolean;

	runningSince?: number;
}

export interface SchedulerExecutorResult {
	target?: "conversation" | "canvas";
	graphId?: string;
	runId?: string;
	ok: boolean;
	conversationId?: string;
	sessionFile?: string;

	backfill?: { conversationId?: string; sessionFile?: string };

	accepted?: boolean;
	error?: string;
}

export type SchedulerExecutor = (
	task: SchedulerTask,
	ctx?: { signal?: AbortSignal },
) => Promise<SchedulerExecutorResult>;

export const SCHEDULER_MIN_INTERVAL_MS = 60_000;
export const SCHEDULER_MAX_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;
export const SCHEDULER_HISTORY_MAX = 20;

export const SCHEDULER_MAX_TASKS = 50;
export const DEFAULT_MAX_CONCURRENT_RUNS = 3;
export const DEFAULT_MAX_RUN_MS = 15 * 60_000;

export const SCHEDULER_OVERDUE_GRACE_MS = DEFAULT_MAX_RUN_MS * 2;

export const SCHEDULER_STUCK_MS = 60 * 60_000;

export const SCHEDULER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export const SCHEDULER_LOST_RUN_ERROR = "结果未知（进程中断，没有留下终态记录）";

export const SCHEDULER_MISSED_RUN_ERROR = "错过触发（停机期间，一次性任务不顺延）";

function randomTaskId(): string {
	const abc = "abcdefghijklmnopqrstuvwxyz0123456789";
	let s = "";
	for (let i = 0; i < 6; i++) s += abc[Math.floor(Math.random() * abc.length)];
	return `task-${s}`;
}

export class SchedulerValidationError extends Error {
	constructor(
		public readonly code: string,
		public readonly messageZh: string,
		public readonly messageEn: string,
	) {
		super(messageZh);
		this.name = "SchedulerValidationError";
	}
}

function sanitizeMaterials(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	const out: string[] = [];
	for (const item of raw) {
		if (typeof item !== "string") continue;
		const ref = item.trim();
		if (!ref) continue;
		out.push(ref);
		if (out.length >= MATERIAL_LIMITS.maxItems) break;
	}
	return out;
}

export function normalizeSchedulerInput(input: SchedulerTaskInput, now = Date.now()): SchedulerTask {
	const idRaw = String(input.id ?? "").trim();
	const id = idRaw || randomTaskId();
	if (!SCHEDULER_ID_RE.test(id)) {
		throw new SchedulerValidationError(
			"invalid_id",
			"任务 id 非法（只收字母/数字/下划线/连字符，≤64 字）",
			"Invalid task id (letters/numbers/underscores/hyphens only, <= 64 chars)",
		);
	}
	const name = String(input.name ?? "")
		.trim()
		.slice(0, 80);
	if (!name) {
		throw new SchedulerValidationError("empty_name", "任务名称不能为空", "Task name cannot be empty");
	}
	const description = String(input.description ?? "")
		.trim()
		.slice(0, 500);
	const cwd = String(input.cwd ?? "").trim();
	if (!cwd) {
		throw new SchedulerValidationError(
			"empty_cwd",
			"执行目标项目（cwd）不能为空",
			"Target project directory (cwd) cannot be empty",
		);
	}
	const kind: SchedulerKind = input.kind === "interval" ? "interval" : "cron";
	let spec: string;
	if (kind === "cron") {
		spec = String(input.spec ?? "")
			.trim()
			.replace(/\s+/g, " ");
		if (!parseCronSpec(spec)) {
			throw new SchedulerValidationError(
				"invalid_cron",
				"cron 表达式非法（要 5 字段：分 时 日 月 周，如 0 9 * * *）",
				"Invalid cron expression (requires 5 fields: min hour day month weekday, e.g. 0 9 * * *)",
			);
		}
	} else {
		const ms = Math.floor(Number(input.spec));
		if (!Number.isFinite(ms) || ms <= 0) {
			throw new SchedulerValidationError("invalid_interval", "间隔毫秒数非法", "Invalid interval milliseconds");
		}
		if (ms < SCHEDULER_MIN_INTERVAL_MS) {
			throw new SchedulerValidationError(
				"interval_too_short",
				`间隔太短（最短 ${SCHEDULER_MIN_INTERVAL_MS / 1000}s，防 token 烧穿）`,
				`Interval too short (minimum ${SCHEDULER_MIN_INTERVAL_MS / 1000}s)`,
			);
		}
		if (ms > SCHEDULER_MAX_INTERVAL_MS) {
			throw new SchedulerValidationError(
				"interval_too_long",
				"间隔太长（最长 30 天）",
				"Interval too long (maximum 30 days)",
			);
		}
		spec = String(ms);
	}
	const timezone = String(input.timezone ?? "").trim();
	if (timezone && !isValidTimeZone(timezone)) {
		throw new SchedulerValidationError(
			"invalid_timezone",
			`时区非法（需 IANA 时区名如 "Asia/Shanghai" / "UTC"）：${timezone}`,
			`Invalid timezone (requires IANA timezone like "Asia/Shanghai" / "UTC"): ${timezone}`,
		);
	}
	if (kind === "cron") {
		const parts = parseCronSpec(spec)!;
		if (nextCronFire(parts, now, timezone || undefined) === null) {
			throw new SchedulerValidationError(
				"unreachable_cron",
				`cron 表达式在可预见的时间范围内不会触发：${spec}`,
				`Cron expression will never fire within the scheduling window: ${spec}`,
			);
		}
	}
	if (input.target !== undefined && input.target !== "conversation" && input.target !== "canvas") {
		throw new SchedulerValidationError("invalid_target", "任务目标非法", "Invalid task target");
	}
	const graphId = String(input.graphId ?? "").trim();
	const target = input.target ?? (graphId ? "canvas" : "conversation");
	if (target === "canvas" && (!/^[A-Za-z0-9._-]{1,64}$/.test(graphId) || graphId === "." || graphId === "..")) {
		throw new SchedulerValidationError(
			"invalid_graph_id",
			"画布工程 id 非法或为空",
			"Invalid or missing canvas graph id",
		);
	}
	const prompt = String(input.prompt ?? "").trim();
	if (!prompt && target === "conversation") {
		throw new SchedulerValidationError(
			"empty_prompt",
			"触发指令（prompt）不能为空",
			"Trigger instruction (prompt) cannot be empty",
		);
	}
	if (prompt.length > 8000) {
		throw new SchedulerValidationError(
			"prompt_too_long",
			"触发指令超长（>8000 字），请裁剪后重试",
			"Trigger instruction too long (>8000 characters), please shorten and retry",
		);
	}
	const model = target === "canvas" ? "" : String(input.model ?? "").trim();
	if (model && !model.includes("/")) {
		throw new SchedulerValidationError(
			"invalid_model",
			"模型格式非法（应为 provider/id）",
			"Invalid model format (expected provider/id)",
		);
	}
	const thinkingLevel = target === "canvas" ? "" : String(input.thinkingLevel ?? "").trim();
	const catchUp: SchedulerCatchUp = input.catchUp === "once" ? "once" : "skip";
	const conversationId = String(input.conversationId ?? "")
		.trim()
		.slice(0, 128);
	const sessionFile = String(input.sessionFile ?? "")
		.trim()
		.slice(0, 1024);
	const botId = String(input.botId ?? "")
		.trim()
		.slice(0, 64);
	const engine = String(input.engine ?? "")
		.trim()
		.slice(0, 32);
	const materials = sanitizeMaterials(input.materials);
	return {
		id,
		target,
		...(target === "canvas" ? { graphId } : {}),
		name,
		description,
		cwd,
		kind,
		spec,
		...(timezone ? { timezone } : {}),
		prompt,
		...(materials.length ? { materials } : {}),
		enabled: input.enabled !== false,
		model,
		thinkingLevel,
		catchUp,
		conversationId: target === "canvas" ? "" : conversationId,
		sessionFile: target === "canvas" ? "" : sessionFile,
		...(target !== "canvas" && botId ? { botId } : {}),
		oneShot: input.oneShot === true,

		ownConversation: input.ownConversation === true,
		newConversationPerRun: input.newConversationPerRun === true,
		engine: engine || "pi",
		createdAt: now,
		updatedAt: now,
	};
}

export function computeNextFire(
	task: Pick<SchedulerTask, "kind" | "spec" | "timezone">,
	fromMs: number,
): number | null {
	try {
		if (task.kind === "cron") {
			const parts = parseCronSpec(task.spec);
			if (!parts) return null;
			return nextCronFire(parts, fromMs, task.timezone);
		}
		const ms = Math.floor(Number(task.spec));
		if (!Number.isFinite(ms) || ms <= 0) return null;
		return Math.floor(Number(fromMs)) + ms;
	} catch {
		return null;
	}
}

export function nextIntervalSlot(slotMs: number, intervalMs: number, nowMs: number): number {
	const iv = Math.max(1, Math.floor(Number(intervalMs)));
	const base = Number.isFinite(slotMs) ? Math.floor(slotMs) : Math.floor(Number(nowMs));
	const now = Number.isFinite(nowMs) ? Math.floor(nowMs) : base;
	const steps = base > now ? 1 : Math.floor((now - base) / iv) + 1;
	return base + steps * iv;
}

export function nextSlotFrom(
	task: Pick<SchedulerTask, "kind" | "spec" | "timezone">,
	slotMs: number,
	nowMs: number,
): number | null {
	const slot = Number.isFinite(slotMs) ? Math.floor(slotMs) : Math.floor(Number(nowMs));
	const now = Number.isFinite(nowMs) ? Math.floor(nowMs) : slot;
	if (task.kind === "interval") {
		const iv = Math.floor(Number(task.spec));
		if (!Number.isFinite(iv) || iv <= 0) return null;
		return nextIntervalSlot(slot, iv, now);
	}
	return computeNextFire(task, Math.max(slot, now));
}

export function scheduleKey(task: Pick<SchedulerTask, "kind" | "spec" | "timezone">): string {
	return `${task.kind}\u0000${task.spec}\u0000${task.timezone ?? ""}`;
}

export function runBudgetMsFor(task: Pick<SchedulerTask, "target">, dialogBudgetMs: number): number {
	return task.target === "canvas" ? 0 : dialogBudgetMs;
}

export function formatBudget(ms: number, lang: "zh" | "en"): string {
	if (ms >= 60_000) {
		const min = Math.round(ms / 60_000);
		return lang === "zh" ? `${min} 分钟` : `${min} minute(s)`;
	}
	const sec = Math.max(1, Math.round(ms / 1000));
	return lang === "zh" ? `${sec} 秒` : `${sec}s`;
}

export function describeIntervalMs(ms: number): string {
	const s = Math.round(ms / 1000);
	if (s < 60) return `每 ${s} 秒`;
	if (s < 3600) {
		const m = Math.floor(s / 60);
		return s % 60 === 0 ? `每 ${m} 分钟` : `每 ${m} 分 ${s % 60} 秒`;
	}
	if (s < 86400) {
		const h = Math.floor(s / 3600);
		return s % 3600 === 0 ? `每 ${h} 小时` : `每 ${h} 小时 ${Math.floor((s % 3600) / 60)} 分`;
	}
	const d = Math.floor(s / 86400);
	return `每 ${d} 天`;
}

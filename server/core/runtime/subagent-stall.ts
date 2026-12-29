export const STALL_ERROR_PREFIX = "stall: no-activity";
export const STALL_SILENT_OBSERVATIONS = 2;
const MAX_TIMESTAMP_MS = 8_640_000_000_000_000;

export interface SubagentStallView {
	streaming?: boolean;
	taskPending?: boolean;
	error?: string;
	canceled?: boolean;
	lastActivityAt?: number;
}

export interface SubagentStallObservation {
	stalled: boolean;
	silent: boolean;
	silentCount: number;
	idleMs?: number;
	reason?: string;
}

export interface SubagentStallTracker {
	observe(
		runId: string,
		snapshot: SubagentStallView,
		opts: { now: number; thresholdMs: number },
	): SubagentStallObservation;
	forget(runId: string): void;
}

interface Tracked {
	silentCount: number;
	firstSeenAt: number;
	lastActivityAt?: number;
}

function isTerminal(snapshot: SubagentStallView): boolean {
	return !snapshot.streaming && (!snapshot.taskPending || !!snapshot.error || !!snapshot.canceled);
}

function isUsableTimestamp(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= MAX_TIMESTAMP_MS;
}

export function isStallError(error: unknown): boolean {
	return typeof error === "string" && error.trim().startsWith(STALL_ERROR_PREFIX);
}

export function formatStallReason(idleMs: number, thresholdMs: number, lastActivityAt?: number): string {
	const idleSecs = Math.max(0, Math.round(idleMs / 1000));
	const thresholdSecs = Math.max(0, Math.round(thresholdMs / 1000));
	const since = isUsableTimestamp(lastActivityAt)
		? ` (last activity ${new Date(lastActivityAt).toISOString()})`
		: " (no activity timestamp)";
	return `${STALL_ERROR_PREFIX} for ${idleSecs}s (threshold ${thresholdSecs}s)${since}`;
}

const trackerByHost = new WeakMap<object, SubagentStallTracker>();

export function stallTrackerFor(host: object): SubagentStallTracker {
	let tracker = trackerByHost.get(host);
	if (!tracker) {
		tracker = createSubagentStallTracker();
		trackerByHost.set(host, tracker);
	}
	return tracker;
}

export function createSubagentStallTracker(): SubagentStallTracker {
	const states = new Map<string, Tracked>();
	return {
		observe(runId, snapshot, opts) {
			const existing = states.get(runId);
			if (isTerminal(snapshot) || opts.thresholdMs <= 0) {
				states.delete(runId);
				return { stalled: false, silent: false, silentCount: 0 };
			}
			const activityAt = isUsableTimestamp(snapshot.lastActivityAt) ? snapshot.lastActivityAt : undefined;
			const entry: Tracked = existing ?? {
				silentCount: 0,
				firstSeenAt: opts.now,
				...(activityAt !== undefined ? { lastActivityAt: activityAt } : {}),
			};
			if (activityAt !== undefined) entry.lastActivityAt = activityAt;
			states.set(runId, entry);

			const baseline = activityAt ?? entry.firstSeenAt;
			const idleMs = Math.max(0, opts.now - baseline);
			if (idleMs <= opts.thresholdMs) {
				entry.silentCount = 0;
				return { stalled: false, silent: false, silentCount: 0, idleMs };
			}
			entry.silentCount += 1;
			const stalled = entry.silentCount >= STALL_SILENT_OBSERVATIONS;
			return {
				stalled,
				silent: true,
				silentCount: entry.silentCount,
				idleMs,
				...(stalled ? { reason: formatStallReason(idleMs, opts.thresholdMs, activityAt) } : {}),
			};
		},
		forget(runId) {
			states.delete(runId);
		},
	};
}

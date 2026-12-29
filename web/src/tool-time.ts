export function formatDuration(ms?: number): string {
	if (ms === undefined || ms < 0 || !Number.isFinite(ms)) return "";
	if (ms < 1000) return `${Math.round(ms)}ms`;
	const totalSec = ms / 1000;
	if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
	const roundedSec = Math.round(totalSec);
	const m = Math.floor(roundedSec / 60);
	const s = roundedSec % 60;
	return `${m}m ${String(s).padStart(2, "0")}s`;
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

export function formatTimeFull(ts?: number): string {
	if (ts === undefined || !Number.isFinite(ts) || ts <= 0) return "";
	const d = new Date(ts);
	const now = new Date();
	const sameDay =
		d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
	const hhmmss = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
	if (sameDay) return hhmmss;
	return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hhmmss}`;
}

export interface ResolvedTimeRange {
	start?: number;
	end?: number;
	durationMs?: number;
}

export function resolveToolTimeRange(
	resultTimestamp?: number,
	durationMs?: number,
	fallbackStatusDurationMs?: number,
): ResolvedTimeRange {
	const dur =
		typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
			? Math.round(durationMs)
			: typeof fallbackStatusDurationMs === "number" &&
				  Number.isFinite(fallbackStatusDurationMs) &&
				  fallbackStatusDurationMs >= 0
				? Math.round(fallbackStatusDurationMs)
				: undefined;
	const end = typeof resultTimestamp === "number" && Number.isFinite(resultTimestamp) ? resultTimestamp : undefined;
	const start = end !== undefined && dur !== undefined ? end - dur : undefined;
	return { start, end, durationMs: dur };
}

export function resolveThinkingTimeRange(messageTimestamp?: number, messageDurationMs?: number): ResolvedTimeRange {
	const start =
		typeof messageTimestamp === "number" && Number.isFinite(messageTimestamp) ? messageTimestamp : undefined;
	const dur =
		typeof messageDurationMs === "number" && Number.isFinite(messageDurationMs) && messageDurationMs >= 0
			? Math.round(messageDurationMs)
			: undefined;
	const end = start !== undefined && dur !== undefined ? start + dur : undefined;
	return { start, end, durationMs: dur };
}

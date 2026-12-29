import type { BgServer, ServerMessage } from "../shared/protocol.js";

const BG_CLEANUP_TICK_MS = 30_000;

export const BG_CLEANUP_FALLBACK_MIN = 30;

export function resolveCleanupThresholdMs(
	minutesOverride: number | undefined,
	policyMinutes: number | undefined,
): number {
	const override = Number(minutesOverride);
	const policy = Number(policyMinutes ?? 0);
	const minutes = Number.isFinite(override) && override > 0 ? override : Number.isFinite(policy) ? policy : 0;
	return (minutes > 0 ? minutes : BG_CLEANUP_FALLBACK_MIN) * 60_000;
}

export interface BackgroundRowsOptions {
	emit(msg: ServerMessage): void;
	flushSnapshot(): void;
	isDisposed(): boolean;

	pluginTasks?(): BgServer[];

	jobs?(): BgServer[];

	killAllJobs?(): string[];

	pruneFinishedJobs?(thresholdMs: number): string[];
	cleanupMinutes?(): number;
}

export class BackgroundRows {
	private cleanupTimer: ReturnType<typeof setInterval> | null = null;

	constructor(private readonly opts: BackgroundRowsOptions) {}

	start(): void {
		if (this.cleanupTimer) return;
		this.cleanupTimer = setInterval(() => void this.tick(), BG_CLEANUP_TICK_MS);
		this.cleanupTimer.unref?.();
	}

	stop(): void {
		if (!this.cleanupTimer) return;
		clearInterval(this.cleanupTimer);
		this.cleanupTimer = null;
	}

	private async tick(): Promise<void> {
		if (this.opts.isDisposed()) return;
		const minutes = Number(this.opts.cleanupMinutes?.() ?? 0);
		if (!Number.isFinite(minutes) || minutes <= 0) return;
		await this.cleanup(minutes * 60_000, { manual: false });
	}

	list(): BgServer[] {
		const out: BgServer[] = [];
		for (const t of this.opts.pluginTasks?.() ?? []) out.push({ kind: "plugin", ...t });
		for (const j of this.opts.jobs?.() ?? []) out.push({ kind: "job", ...j });
		return out;
	}

	push(): void {
		this.opts.emit({ type: "bg_servers", servers: this.list() });
	}

	async killAll(): Promise<string[]> {
		const killedJobs = this.opts.killAllJobs?.() ?? [];
		const killed: string[] = killedJobs.map((id) => `job:${id}`);

		this.push();
		this.opts.flushSnapshot();
		return killed;
	}

	async cleanup(thresholdMs: number, opts: { manual: boolean }): Promise<string[]> {
		const pruned = this.opts.pruneFinishedJobs?.(thresholdMs) ?? [];
		const minutes = Math.round(thresholdMs / 60_000);
		if (pruned.length > 0) {

			this.push();
			this.opts.emit({
				type: "notice",
				level: "info",
				text: `已清理 ${pruned.length} 条已完成后台任务（闲置超 ${minutes} 分钟）`,
				textEn: `Cleaned ${pruned.length} finished background task(s) (idle over ${minutes} min)`,
			});
		} else if (opts.manual) {
			this.opts.emit({
				type: "notice",
				level: "info",
				text: `没有需要清理的后台任务（阈值 ${minutes} 分钟；运行中的任务不算）`,
				textEn: `No background task to clean (threshold ${minutes} min; running jobs excluded)`,
			});
		}

		if (pruned.length > 0 || opts.manual) this.opts.flushSnapshot();
		return pruned.map((id) => `job:${id}`);
	}
}

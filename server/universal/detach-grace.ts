export interface DetachGraceHost {
	isDisposed: () => boolean;
	sinkCount: () => number;
	onExpire: () => void;
}

export class DetachGrace {
	private timer: NodeJS.Timeout | null = null;
	private expired = false;

	constructor(
		private readonly graceMs: number,
		private readonly host: DetachGraceHost,
	) {}

	noteAttached(): void {
		this.expired = false;
		this.clear();
	}

	arm(): void {
		this.clear();
		this.expired = false;
		this.timer = setTimeout(() => {
			this.timer = null;
			if (this.host.isDisposed() || this.host.sinkCount() > 0) return;
			this.expired = true;
			this.host.onExpire();
		}, this.graceMs);
		this.timer.unref?.();
	}

	clear(): void {
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
	}

	canWait(): boolean {
		return this.host.sinkCount() === 0 && this.timer !== null && !this.expired && !this.host.isDisposed();
	}
}

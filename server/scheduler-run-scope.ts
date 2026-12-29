import { Scope } from "../shared/scope.js";

export interface SchedulerRunScope {

	readonly signal: AbortSignal;

	readonly budgetExceeded: boolean;

	wait<T>(work: Promise<T>, onBudget: () => void): Promise<T>;

	dispose(reason: string): void;
}

export function createSchedulerRunScope(input: {
	taskId: string;

	maxRunMs: number;

	parent?: Scope;
}): SchedulerRunScope {
	const scope = input.parent
		? input.parent.derive(`scheduler:run:${input.taskId}`)
		: new Scope(undefined, `scheduler:run:${input.taskId}`);
	const ac = new AbortController();
	scope.effect(() => () => ac.abort());
	let budgetHit = false;
	let budgetTimer: ReturnType<typeof setTimeout> | null = null;

	const clearBudget = (): void => {
		if (!budgetTimer) return;
		clearTimeout(budgetTimer);
		budgetTimer = null;
	};

	return {
		signal: ac.signal,
		get budgetExceeded(): boolean {
			return budgetHit;
		},
		async wait<T>(work: Promise<T>, onBudget: () => void): Promise<T> {
			if (input.maxRunMs > 0 && !budgetHit) {
				budgetTimer = setTimeout(() => {
					budgetTimer = null;
					budgetHit = true;

					ac.abort();
					onBudget();
				}, input.maxRunMs);

				budgetTimer.unref?.();
				scope.effect(() => clearBudget);
			}
			try {
				return await work;
			} finally {
				clearBudget();
			}
		},
		dispose: (reason) => scope.dispose(reason),
	};
}

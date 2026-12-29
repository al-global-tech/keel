export interface UnitOfWork {

	onCleanup(cleanup: () => void | Promise<void>): void;

	commit(): void;
}

export async function withUnitOfWork<T>(fn: (unit: UnitOfWork) => Promise<T>): Promise<T> {
	let cleanups: (() => void | Promise<void>)[] = [];
	let committed = false;
	const unit: UnitOfWork = {
		onCleanup(cleanup) {
			if (committed) return;
			cleanups.push(cleanup);
		},
		commit() {
			committed = true;
			cleanups = [];
		},
	};

	const rollback = async (): Promise<void> => {
		for (const cleanup of [...cleanups].reverse()) {
			try {
				await cleanup();
			} catch {}
		}
	};
	try {
		const result = await fn(unit);

		if (!committed) await rollback();
		return result;
	} catch (error) {
		await rollback();
		throw error;
	}
}

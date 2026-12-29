const tails = new WeakMap<object, Promise<unknown>>();

export function runWorkspaceCommand<T>(session: object, run: () => Promise<T> | T): Promise<T> {
	const prev = tails.get(session) ?? Promise.resolve();
	const next = prev.then(run, run);
	const tail = next.then(
		() => undefined,
		() => undefined,
	);
	tails.set(session, tail);
	void tail.then(() => {
		if (tails.get(session) === tail) tails.delete(session);
	});
	return next;
}

export function workspaceCommandPending(session: object): boolean {
	return tails.has(session);
}

const targetSeqs = new WeakMap<object, number>();

export function claimWorkspaceTarget(session: object): number {
	const seq = (targetSeqs.get(session) ?? 0) + 1;
	targetSeqs.set(session, seq);
	return seq;
}

export function workspaceTargetStale(session: object, seq: number): boolean {
	return (targetSeqs.get(session) ?? 0) !== seq;
}

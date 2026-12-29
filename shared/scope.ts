export type DisposeReason = string;

type Listener = (arg: unknown) => unknown;

export class Scope {
	readonly children = new Set<Scope>();
	private readonly effects: Array<() => void> = [];
	private readonly listeners = new Map<string, Listener[]>();
	private readonly services = new Map<string, unknown>();
	private disposedWith: DisposeReason | null = null;

	constructor(
		readonly parent: Scope | undefined = undefined,
		readonly name = "",
	) {
		parent?.children.add(this);
	}

	get disposed(): boolean {
		return this.disposedWith !== null;
	}

	get disposeReason(): DisposeReason | null {
		return this.disposedWith;
	}

	effect(fn: () => (() => void) | void): void {
		if (this.disposedWith !== null) {
			runTeardown(fn());
			return;
		}
		const teardown = fn();
		if (typeof teardown === "function") this.effects.push(teardown);
	}

	on(event: string, fn: Listener): void {
		if (this.disposedWith !== null) return;
		const list = this.listeners.get(event) ?? [];
		list.push(fn);
		this.listeners.set(event, list);
		this.effect(() => () => {
			const current = this.listeners.get(event);
			if (!current) return;
			const next = current.filter((item) => item !== fn);
			if (next.length > 0) this.listeners.set(event, next);
			else this.listeners.delete(event);
		});
	}

	emit(event: string, arg: unknown): unknown[] {
		const results: unknown[] = [];
		for (const fn of [...(this.listeners.get(event) ?? [])]) {
			try {
				results.push(fn(arg));
			} catch (error) {
				results.push(error);
			}
		}
		return results;
	}

	bail<T = unknown>(event: string, arg: unknown): T | null {
		for (const fn of [...(this.listeners.get(event) ?? [])]) {
			const result = fn(arg);
			if (result !== undefined && result !== null) return result as T;
		}
		return null;
	}

	setTimeout(fn: () => void, ms: number): void {
		const id = setTimeout(fn, ms);
		this.effect(() => () => clearTimeout(id));
	}

	setInterval(fn: () => void, ms: number): void {
		const id = setInterval(fn, ms);
		this.effect(() => () => clearInterval(id));
	}

	derive(name = ""): Scope {
		const child = new Scope(this, name);
		if (this.disposedWith !== null) child.dispose(this.disposedWith);
		return child;
	}

	provide<T>(name: string, value: T): void {
		if (this.disposedWith !== null) return;
		this.services.set(name, value);
		this.effect(() => () => this.services.delete(name));
	}

	inject<T>(name: string): T | undefined {
		return this.services.get(name) as T | undefined;
	}

	dispose(reason: DisposeReason): void {
		if (this.disposedWith !== null) return;
		this.disposedWith = reason;
		for (const child of [...this.children]) child.dispose(reason);
		this.children.clear();
		for (const teardown of this.effects.reverse()) runTeardown(teardown);
		this.effects.length = 0;
		const listeners = [...(this.listeners.get("dispose") ?? [])];
		this.listeners.clear();
		for (const fn of listeners) {
			try {
				fn(reason);
			} catch {}
		}
		this.parent?.children.delete(this);
		this.services.clear();
	}
}

function runTeardown(teardown: (() => void) | void): void {
	if (typeof teardown !== "function") return;
	try {
		teardown();
	} catch {}
}

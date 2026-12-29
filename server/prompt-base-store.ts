export interface PromptBaseRecord {

	system: string;

	soul: string;
	append: readonly string[];
}

const EMPTY: PromptBaseRecord = { system: "", soul: "", append: [] };

const store = new WeakMap<object, PromptBaseRecord>();

function writeRecord(loader: object | undefined, record: { system?: unknown; soul?: unknown; append?: unknown }): void {
	if (!loader) return;
	const system = typeof record.system === "string" ? record.system : "";
	store.set(loader, {
		system,

		soul: typeof record.soul === "string" && record.soul ? record.soul : system,
		append: Array.isArray(record.append) ? (record.append as string[]).slice() : [],
	});
}

export function readPromptBase(loader: object | undefined): PromptBaseRecord {
	if (!loader) return EMPTY;
	const recorded = store.get(loader);
	if (recorded) return recorded;

	const source = loader as {
		getSystemPrompt?: () => string | undefined;
		getAppendSystemPrompt?: () => string[];
	};
	const system = source.getSystemPrompt?.() ?? "";
	const append = source.getAppendSystemPrompt?.() ?? [];
	return { system, soul: system, append: append.slice() };
}

export function recordPromptBaseLoader(loader: object | undefined, record: PromptBaseRecord): void {
	writeRecord(loader, record);
}

export interface PromptBaseObservers {
	systemPromptOverride: (base?: string) => string | undefined;
	appendSystemPromptOverride: (base: string[]) => string[];
	bind(loader: object | undefined): void;
}

export interface PromptBaseHandlers {

	soul?: () => string | undefined;
	append?: (base: string[]) => string[];
}

export function createPromptBaseObservers(handlers: PromptBaseHandlers = {}): PromptBaseObservers {
	const observed: { system: string; soul: string; append: string[] } = { system: "", soul: "", append: [] };
	let loader: object | undefined;
	const write = () => writeRecord(loader, observed);
	return {
		systemPromptOverride: (base?: string) => {
			const observedBase = typeof base === "string" ? base : undefined;
			const candidate = handlers.soul?.();
			const override = candidate && candidate.trim() ? candidate : undefined;
			observed.system = observedBase ?? "";
			observed.soul = override ?? observedBase ?? "";
			write();
			return override ?? observedBase;
		},
		appendSystemPromptOverride: (base: string[]) => {
			observed.append = base.slice();
			write();
			return handlers.append ? handlers.append(base) : base;
		},
		bind: (next: object | undefined) => {
			loader = next;
			write();
		},
	};
}

export interface ToolGatingInput {

	catalog: readonly string[];

	disabled: readonly string[];

	onDemand: readonly string[];

	loaded: readonly string[];
	platformSupported: (name: string) => boolean;
}

export function resolveActiveToolNames(input: ToolGatingInput): string[] {
	const loaded = new Set(input.loaded);
	const removed = new Set(input.disabled);
	for (const name of input.onDemand) {
		if (!loaded.has(name)) removed.add(name);
	}
	const active: string[] = [];
	const seen = new Set<string>();
	for (const name of input.catalog) {
		if (seen.has(name)) continue;
		seen.add(name);
		if (removed.has(name)) continue;
		if (!input.platformSupported(name)) continue;
		active.push(name);
	}
	return active;
}

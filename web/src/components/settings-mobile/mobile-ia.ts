export interface SettingsTabLike {
	id: string;
}

export interface GroupedTabs<T> {
	key: string;
	tabs: T[];
}

export function groupTabs<T extends SettingsTabLike>(
	tabs: readonly T[],
	groupOf: (id: string) => string,
	groupKeys: readonly string[],
): Array<GroupedTabs<T>> {
	const keys = [...groupKeys];
	const buckets = new Map<string, T[]>();
	for (const key of keys) buckets.set(key, []);
	const fallback = keys.at(-1);
	for (const tab of tabs) {
		const wanted = groupOf(tab.id);
		const bucket = buckets.get(wanted) ?? (fallback ? buckets.get(fallback) : undefined);
		bucket?.push(tab);
	}
	return keys.map((key) => ({ key, tabs: buckets.get(key) ?? [] }));
}

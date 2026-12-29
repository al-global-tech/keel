export type ModelChoiceSource = {
	id: string;
	provider?: string | null;
	name?: string | null;
	enabled?: boolean;
};

export type ModelChoiceRow = { key: string; label: string };
export type ModelChoiceGroup = { provider: string; rows: ModelChoiceRow[] };

export function bareModelId(id: string, provider?: string): string {
	const trimmed = provider?.trim();
	if (trimmed) return id.startsWith(`${trimmed}/`) ? id.slice(trimmed.length + 1) : id;
	return id.includes("/") ? id.slice(id.indexOf("/") + 1) : id;
}

export function canonicalModelKey(provider: string, id: string): string {
	const trimmed = provider.trim();
	if (!trimmed) return id;
	return id.includes("/") ? id : `${trimmed}/${id}`;
}

export function groupModelsByProvider(models: readonly ModelChoiceSource[]): ModelChoiceGroup[] {
	const groups = new Map<string, ModelChoiceRow[]>();
	const seen = new Set<string>();
	for (const model of models) {
		if (model.enabled === false) continue;
		const id = model.id?.trim();
		if (!id) continue;
		const provider = model.provider?.trim() ?? "";
		const key = canonicalModelKey(provider, id);
		if (seen.has(key)) continue;
		seen.add(key);
		const bare = bareModelId(id, provider);
		const rows = groups.get(provider) ?? [];
		rows.push({ key, label: model.name ? `${model.name} (${bare})` : bare });
		groups.set(provider, rows);
	}
	return [...groups.entries()]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([provider, rows]) => ({ provider, rows: rows.sort((a, b) => a.label.localeCompare(b.label)) }));
}

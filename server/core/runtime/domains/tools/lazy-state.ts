import type { LazyCatalogInput, LazyCatalogProbe, LazySettingsSnapshot } from "../../contracts/prompt-render.js";
import { normalizeLazyOnDemandList, partitionLazyTools } from "../../../../../shared/tool-catalog.js";
import { isNeverLazyTool } from "../../tool-names.js";

const loadedBySession = new WeakMap<object, Set<string>>();

export function lazyOnDemandOf(settings: LazySettingsSnapshot | undefined): string[] {
	if (!settings) return [];
	try {
		return normalizeLazyOnDemandList(settings.toolOnDemandTools);
	} catch {
		return [];
	}
}

export function lazyEffectiveOf(settings: LazySettingsSnapshot | undefined): boolean {
	return settings?.toolLazyLoading === true && lazyOnDemandOf(settings).length > 0;
}

export function loadedLazyToolsOf(
	session: object,
	activeNames: readonly string[],
	onDemand: readonly string[],
): ReadonlySet<string> {
	const existing = loadedBySession.get(session);
	if (existing) return existing;
	const onDemandSet = new Set(onDemand);
	const set = new Set(activeNames.filter((n) => !isNeverLazyTool(n) && onDemandSet.has(n)));
	loadedBySession.set(session, set);
	return set;
}

export function markLazyToolsLoaded(session: object, names: readonly string[]): void {
	const set = loadedBySession.get(session) ?? new Set<string>();
	for (const name of names) set.add(name);
	loadedBySession.set(session, set);
}

export function lazyCatalogInput(input: {
	all: readonly string[];
	allowed: readonly string[] | Set<string>;
	onDemand: readonly string[];
	loaded?: readonly string[] | ReadonlySet<string>;
	deferred?: readonly string[];
}): LazyCatalogInput {
	const part = partitionLazyTools({
		all: input.all,
		allowed: input.allowed,
		onDemand: input.onDemand,
		loaded: input.loaded ? [...input.loaded] : [],
	});
	const inCatalog = new Set<string>([...part.pending, ...part.loadedLazy]);
	const deferred = new Set(input.deferred ?? []);
	const catalog: string[] = [];
	for (const name of input.all) {
		if (!inCatalog.has(name) || deferred.has(name)) continue;
		catalog.push(name);
	}
	return { resident: part.resident, catalog };
}

export function lazyCatalogResolve(probe: LazyCatalogProbe): LazyCatalogInput | undefined {
	if (!lazyEffectiveOf(probe.settings)) return undefined;
	const onDemand = lazyOnDemandOf(probe.settings);
	const loaded = loadedLazyToolsOf(probe.session, probe.active, onDemand);
	const tools = lazyCatalogInput({
		all: probe.all,
		allowed: probe.allowed ?? probe.all,
		onDemand,
		loaded,
		deferred: probe.deferred,
	});

	return tools.catalog.length === 0 ? undefined : tools;
}

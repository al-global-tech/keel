import { pick, type ServerLang } from "../../i18n.js";
import {
	filterToolsByPreset,
	normalizeLazyOnDemandList,
	partitionLazyTools,
} from "../../../../../shared/tool-catalog.js";
import { isNeverLazyTool } from "../../tool-names.js";

export interface LazyLoadPlanInput {

	names: readonly string[];

	all: readonly string[];

	active: readonly string[];

	loaded: ReadonlySet<string>;

	onDemand: readonly string[];

	disabled: ReadonlySet<string>;

	preset: string;
	lang: ServerLang;
}

export interface LazyLoadPlan {
	accepted: string[];
	rejected: { name: string; reason: string }[];
}

export function planLazyTools(input: LazyLoadPlanInput): LazyLoadPlan {
	const lang = input.lang;
	const known = new Set(input.all);
	const active = new Set(input.active);

	const presetAllowed = new Set(filterToolsByPreset(input.all, input.preset));
	const onDemand = new Set(normalizeLazyOnDemandList(input.onDemand));
	const accepted: string[] = [];
	const rejected: { name: string; reason: string }[] = [];
	for (const name of input.names) {
		if (!known.has(name)) {
			rejected.push({
				name,
				reason: pick(
					lang,
					"未知工具名（看目录里的名字）",
					"unknown tool name (use a catalog name)",
					"loadtools.unknown",
				),
			});
			continue;
		}
		if (isNeverLazyTool(name)) {
			rejected.push({
				name,
				reason: pick(lang, "常驻核心工具，无需加载", "always available without loading", "loadtools.always"),
			});
			continue;
		}
		if (input.loaded.has(name) && active.has(name)) {
			rejected.push({ name, reason: pick(lang, "已经加载过了", "already loaded", "loadtools.already") });
			continue;
		}

		if (!onDemand.has(name)) {
			rejected.push({
				name,
				reason: pick(
					lang,
					"常驻工具，无需加载（不在按需名单里，直接调用即可）",
					"always available without loading (not in the on-demand list, call it directly)",
					"loadtools.always",
				),
			});
			continue;
		}
		if (input.disabled.has(name)) {
			rejected.push({
				name,
				reason: pick(
					lang,
					"已被关闭，或在当前模式下被拦截",
					"disabled, or blocked in the current mode",
					"loadtools.disabled",
				),
			});
			continue;
		}
		if (!presetAllowed.has(name)) {
			rejected.push({
				name,
				reason: pick(lang, "当前预设不允许使用它", "not allowed by the current preset", "loadtools.preset"),
			});
			continue;
		}
		accepted.push(name);
	}
	return { accepted, rejected };
}

export function pendingLazyToolNames(input: {
	all: readonly string[];
	active: readonly string[];
	onDemand: readonly string[];
	loaded: ReadonlySet<string>;
}): string[] {
	const active = new Set(input.active);
	return partitionLazyTools({
		all: input.all,
		allowed: input.all,
		onDemand: input.onDemand,
		loaded: [...input.loaded],
	}).pending.filter((name) => !active.has(name));
}

import { isZhLocale } from "./pick-locale";

export interface PluginDisplayInfo {
	id: string;
	name?: string;
	nameEn?: string;
	description?: string;
	descriptionEn?: string;
}

function normalized(value: string | undefined): string {
	return typeof value === "string" ? value.trim() : "";
}

export function pluginDisplayName(plugin: PluginDisplayInfo, locale: string | null | undefined): string {
	const zh = normalized(plugin.name) || plugin.id;
	if (isZhLocale(locale)) return zh;
	return normalized(plugin.nameEn) || zh;
}

export function pluginDisplayDescription(
	plugin: PluginDisplayInfo,
	locale: string | null | undefined,
): string | undefined {
	const zh = normalized(plugin.description);
	const en = normalized(plugin.descriptionEn);
	if (isZhLocale(locale)) return zh || en || undefined;
	return en || zh || undefined;
}

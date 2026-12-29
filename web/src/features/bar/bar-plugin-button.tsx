import type { ReactNode } from "react";
import { hostEntryIcon } from "../../host-icon";
import type { UiSlotEntry } from "../../ui-slots";
import type { ChatState } from "../../use-chat";
import type { BarButtonDescriptor, BarItemProps, ViewName } from "./types";

export function resolvePluginBarButton(params: {
	entry: UiSlotEntry;
	bar: BarItemProps["bar"];
	chat: ChatState;
	view?: ViewName;
	plugins?: BarItemProps["plugins"];
	onViewChange?: BarItemProps["onViewChange"];
	onUiAction?: BarItemProps["onUiAction"];
}): BarButtonDescriptor {
	const { entry, bar, chat, view, plugins, onViewChange, onUiAction } = params;

	if (entry.kind === "view") {
		const target = entry.view ?? "";

		const isModalLauncher = Boolean((entry.opens ?? "").trim());
		const isActive = !isModalLauncher && view === target;
		const pluginList = plugins ?? chat.plugins ?? [];
		const meta = pluginList.find((p) => `plugin:${p.id}` === entry.source);
		const isBroken = Boolean(meta?.error);

		const iconNode: ReactNode = hostEntryIcon(
			{ icon: entry.icon || meta?.icon, iconSvg: entry.iconSvg || meta?.iconSvg },
			"bar-item-icon",
		);

		return {
			iconNode,
			labelText: entry.label,
			badgeNode: null,
			isActive,
			isTab: !isModalLauncher,
			extraClasses: `${isModalLauncher ? "chip" : "plugin-tab"}${isBroken ? " broken" : ""}`,
			tipOverride: meta?.error ? `${entry.label}: ${meta.error}` : undefined,
			onClick: () => (isModalLauncher ? onUiAction?.(entry) : onViewChange?.(target as ViewName)),
		};
	}

	const iconNode: ReactNode = hostEntryIcon({ icon: entry.icon, iconSvg: entry.iconSvg }, "bar-item-icon");

	return {
		iconNode,
		labelText: entry.label,
		badgeNode: entry.badge ? <span className="bar-item-badge">{entry.badge}</span> : null,
		isActive: false,
		isTab: false,
		extraClasses: bar === "bottom" ? "status-item status-action chip" : "chip",
		onClick: () => onUiAction?.(entry),
	};
}

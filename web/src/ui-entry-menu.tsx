import {
	createContext,
	useCallback,
	useContext,
	useMemo,
	type MouseEvent as ReactMouseEvent,
	type ReactNode,
} from "react";
import { appSend } from "./app-globals";
import { isEditableTarget } from "./editable-target";
import { openContextMenu } from "./context-menu-state";
import { useT, type Translate } from "./i18n";
import type { UiLayoutPrefs, UiSlotId } from "./types";
import { applyIconHide } from "./ui-layout-edit";
import { HIDDEN_FROM_LAYOUT_ITEM_IDS, REQUIRED_TOPBAR_ITEM_IDS, restoreUiItem, type UiSlotEntry } from "./ui-slots";

export type UiEntryBar = "top" | "bottom" | "left" | "right";

const BAR_SLOT: Readonly<Record<UiEntryBar, UiSlotId>> = {
	top: "topbar.primary",
	bottom: "bottombar",
	left: "sidebar.left",
	right: "sidebar.right",
};

const BAR_LABEL_KEY: Readonly<Record<UiEntryBar, "moveToTop" | "moveToBottom" | "moveToLeft" | "moveToRight">> = {
	top: "moveToTop",
	bottom: "moveToBottom",
	left: "moveToLeft",
	right: "moveToRight",
};

const BAR_ORDER: readonly UiEntryBar[] = ["top", "bottom", "left", "right"];

const HIDE_ITEM_ID = "host:hide-item";
const RESTORE_ITEM_ID = "host:restore-item";
const MOVE_ITEM_PREFIX = "host:move-";

export function isHideableUiEntry(id: string): boolean {
	return !REQUIRED_TOPBAR_ITEM_IDS.has(id) && !HIDDEN_FROM_LAYOUT_ITEM_IDS.has(id);
}

export function hideUiEntry(layout: UiLayoutPrefs | undefined, id: string): UiLayoutPrefs {
	return applyIconHide(layout, id);
}

export function moveUiEntryToBar(layout: UiLayoutPrefs | undefined, id: string, bar: UiEntryBar): UiLayoutPrefs {
	const slots = { ...layout?.slots, [id]: BAR_SLOT[bar] };
	const align = { ...layout?.align };
	if ((bar === "left" || bar === "right") && !align[id]) align[id] = "center";
	return {
		...layout,
		slots,
		...(align[id] ? { align } : {}),
	};
}

export function hasUiEntryOverrides(layout: UiLayoutPrefs | undefined, entry: UiSlotEntry): boolean {
	return (
		(entry.userOverrides?.length ?? 0) > 0 ||
		Boolean(
			layout?.slots?.[entry.id] ||
			layout?.labels?.[entry.id] ||
			layout?.align?.[entry.id] ||
			layout?.order?.includes(entry.id),
		)
	);
}

function menuItem(id: string, label: string, order: number): UiSlotEntry {
	return {
		id,
		slot: "contextmenu.topbar",
		source: "host",
		label,
		kind: "action",
		order,
		align: "start",
		hidden: false,
		userOverrides: [],
		arrangedBy: [],
	};
}

export interface OpenUiEntryMenuOptions {
	event: ReactMouseEvent;
	entry: UiSlotEntry;
	t: Translate;
	layout?: UiLayoutPrefs;

	bar?: UiEntryBar;

	uiContextEntries?: UiSlotEntry[];
}

export function openUiEntryMenu({ event, entry, t, layout, bar, uiContextEntries }: OpenUiEntryMenuOptions): void {
	event.preventDefault();
	event.stopPropagation();

	const items: UiSlotEntry[] = [];
	if (bar) {
		BAR_ORDER.forEach((target, index) => {
			if (target === bar) return;
			items.push(menuItem(`${MOVE_ITEM_PREFIX}${target}`, t(BAR_LABEL_KEY[target]), 10 + index * 10));
		});
	}
	if (isHideableUiEntry(entry.id)) items.push(menuItem(HIDE_ITEM_ID, t("uiLayoutHide"), 50));
	if (hasUiEntryOverrides(layout, entry)) items.push(menuItem(RESTORE_ITEM_ID, t("uiLayoutRestore"), 60));

	if (bar && uiContextEntries && uiContextEntries.length > 0) items.push(...uiContextEntries);

	openContextMenu({
		x: event.clientX,
		y: event.clientY,
		slot: "contextmenu.topbar",
		target: { id: entry.id, label: entry.label },
		entries: items,
		onHostAction: (action) => {
			if (action.id === HIDE_ITEM_ID) {
				appSend({ type: "set_settings", uiLayout: hideUiEntry(layout, entry.id) });
				return;
			}
			if (action.id === RESTORE_ITEM_ID) {
				appSend({ type: "set_settings", uiLayout: restoreUiItem(layout, entry.id) });
				return;
			}
			if (!action.id.startsWith(MOVE_ITEM_PREFIX)) return;
			const target = action.id.slice(MOVE_ITEM_PREFIX.length) as UiEntryBar;
			if (!(target in BAR_SLOT)) return;
			appSend({ type: "set_settings", uiLayout: moveUiEntryToBar(layout, entry.id, target) });
		},
	});
}

export interface UiEntryMenuEnv {
	layout?: UiLayoutPrefs;
	uiContextEntries?: UiSlotEntry[];
}

const UiEntryMenuContext = createContext<UiEntryMenuEnv>({});

export function UiEntryMenuProvider({
	layout,
	uiContextEntries,
	children,
}: UiEntryMenuEnv & { children: ReactNode }): ReactNode {
	const value = useMemo<UiEntryMenuEnv>(() => ({ layout, uiContextEntries }), [layout, uiContextEntries]);
	return <UiEntryMenuContext.Provider value={value}>{children}</UiEntryMenuContext.Provider>;
}

export type OpenUiEntryMenuAt = (event: ReactMouseEvent, entry: UiSlotEntry, bar?: UiEntryBar) => void;

export function useUiEntryMenu(): OpenUiEntryMenuAt {
	const { layout, uiContextEntries } = useContext(UiEntryMenuContext);
	const t = useT();
	return useCallback<OpenUiEntryMenuAt>(
		(event, entry, bar) => openUiEntryMenu({ event, entry, t, layout, bar, uiContextEntries }),
		[layout, t, uiContextEntries],
	);
}

export function UiEntryMenuAnchor({
	entry,
	bar,
	children,
}: {
	entry: UiSlotEntry;
	bar?: UiEntryBar;
	children: ReactNode;
}): ReactNode {
	const openEntryMenu = useUiEntryMenu();
	if (!isHideableUiEntry(entry.id)) return children;
	return (
		<span
			className="ui-entry-anchor"
			onContextMenu={(event) => {

				if (isEditableTarget(event.target)) return;
				openEntryMenu(event, entry, bar);
			}}
		>
			{children}
		</span>
	);
}

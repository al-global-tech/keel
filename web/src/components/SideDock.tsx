import { useEffect, useRef, useState } from "react";
import { FiChevronLeft, FiChevronRight } from "react-icons/fi";
import { groupByAlign, type UiSlotEntry } from "../ui-slots";
import { ICON_EDIT_ALIGNS } from "../ui-layout-edit";
import { useI18n } from "../i18n";
import { useOverlayZIndex } from "../overlay-stack";
import { useCoarsePointer } from "../use-coarse-pointer";
import { BarItem, type BarHostProps } from "./BarItem";

interface SideDockProps {
	side: "left" | "right";
	items: UiSlotEntry[];

	barProps: BarHostProps;
}

const TIP_DELAY_MS = 220;

export function SideDock({ side, items, barProps }: SideDockProps) {
	const { t } = useI18n();
	const chat = barProps.chat;
	const [collapsed, setCollapsed] = useState(false);
	const dockRef = useRef<HTMLDivElement>(null);
	const [tip, setTip] = useState<{ label: string; x: number; y: number } | null>(null);
	const tipTimer = useRef<number | null>(null);
	const pendingRef = useRef<HTMLElement | null>(null);
	const tipZIndex = useOverlayZIndex(tip !== null);
	const coarse = useCoarsePointer();

	const layout = chat.settings?.uiLayout;
	const floating = layout?.sideDockFloat === true;
	const floatCls = floating ? " side-dock-float" : "";

	const visibleItems = items.filter((e) => !e.hidden);
	const collapsedFloat = floating && collapsed;

	const clearTip = () => {
		if (tipTimer.current !== null) {
			window.clearTimeout(tipTimer.current);
			tipTimer.current = null;
		}
		pendingRef.current = null;
		setTip(null);
	};

	const scheduleTip = (el: HTMLElement) => {
		if (coarse) return;

		if (pendingRef.current === el) return;
		const label = el.getAttribute("data-tip");
		if (!label) return;
		pendingRef.current = el;
		if (tipTimer.current !== null) window.clearTimeout(tipTimer.current);
		tipTimer.current = window.setTimeout(() => {
			tipTimer.current = null;
			const rect = el.getBoundingClientRect();
			if (rect.width === 0 && rect.height === 0) return;
			const y = Math.min(Math.max(rect.top + rect.height / 2, 24), window.innerHeight - 24);
			setTip({ label, x: side === "left" ? rect.right + 8 : rect.left - 8, y });
		}, TIP_DELAY_MS);
	};

	useEffect(() => {
		if (coarse) return;
		dockRef.current?.querySelectorAll("[title]").forEach((el) => el.removeAttribute("title"));
	});

	useEffect(() => {
		return () => {
			if (tipTimer.current !== null) window.clearTimeout(tipTimer.current);
		};
	}, []);

	useEffect(() => {
		if (!tip) return;
		const hide = () => setTip(null);
		window.addEventListener("scroll", hide, true);
		window.addEventListener("resize", hide);
		return () => {
			window.removeEventListener("scroll", hide, true);
			window.removeEventListener("resize", hide);
		};
	}, [tip]);

	if (visibleItems.length === 0) {
		return null;
	}

	const groups = groupByAlign(visibleItems);

	const renderDockItem = (item: UiSlotEntry) => <BarItem key={item.id} entry={item} bar={side} {...barProps} />;

	return (
		<div
			ref={dockRef}
			className={`side-dock side-dock-${side}${collapsedFloat ? " side-dock-collapsed" : ""}${floatCls}`}
			onPointerOver={(e) => {
				const el = (e.target as HTMLElement).closest?.("[data-tip]");
				if (el instanceof HTMLElement) scheduleTip(el);
			}}
			onPointerOut={(e) => {
				const el = (e.target as HTMLElement).closest?.("[data-tip]");
				if (!el) return;

				const next = e.relatedTarget;
				if (next instanceof Node && el.contains(next)) return;
				clearTip();
			}}
			onPointerDown={clearTip}
			onScrollCapture={clearTip}
			onFocusCapture={(e) => {
				const el = e.target as HTMLElement;
				if (el.hasAttribute?.("data-tip")) scheduleTip(el);
			}}
			onBlurCapture={clearTip}
		>
			{collapsedFloat ? (
				<button
					type="button"
					className="side-dock-btn side-dock-toggle-btn"
					data-tip={`${t("sideDockExpand")} (${visibleItems.length})`}
					onClick={() => setCollapsed(false)}
					aria-label={t("sideDockExpand")}
				>
					{side === "left" ? <FiChevronRight /> : <FiChevronLeft />}
				</button>
			) : (
				<>
					{floating && (
						<button
							type="button"
							className="side-dock-btn side-dock-collapse-btn"
							data-tip={t("sideDockCollapse")}
							onClick={() => setCollapsed(true)}
							aria-label={t("sideDockCollapse")}
						>
							{side === "left" ? <FiChevronLeft /> : <FiChevronRight />}
						</button>
					)}
					{ICON_EDIT_ALIGNS.map((align) => (
						<div key={align} className={`side-dock-slot side-dock-slot-${align}`}>
							{groups[align].length > 0 && <div className="side-dock-seg">{groups[align].map(renderDockItem)}</div>}
						</div>
					))}
				</>
			)}
			{tip && (
				<div
					className="rail-tip"
					role="tooltip"
					style={{
						left: tip.x,
						top: tip.y,
						zIndex: tipZIndex,
						transform: side === "right" ? "translate(-100%, -50%)" : "translate(0, -50%)",
					}}
				>
					{tip.label}
				</div>
			)}
		</div>
	);
}

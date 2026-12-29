import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useFloatingPanel } from "../use-floating-panel";
import type { FooterStatusContent } from "../footer-status";

export interface FooterSlotPopoverProps {

	anchor: HTMLElement | null;

	content: FooterStatusContent;
	onClose: () => void;
}

export function FooterSlotPopover({ anchor, content, onClose }: FooterSlotPopoverProps) {
	const bodyRef = useRef<HTMLDivElement>(null);
	const { panelRef, style, measure } = useFloatingPanel({
		anchor,
		side: "top",
		align: "right",
		gap: 6,
		onClose,
	});

	useLayoutEffect(() => {
		const host = bodyRef.current;
		if (!host) return;
		const cleanup = content.render(host);
		measure();
		return () => {
			if (typeof cleanup === "function") cleanup();
			host.innerHTML = "";
		};

		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [content]);

	useEffect(() => {
		const panel = panelRef.current;
		if (!panel || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => measure());
		observer.observe(panel);
		return () => observer.disconnect();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	useEffect(() => {
		const panel = panelRef.current;
		const label = panel?.querySelector<HTMLElement>("button");
		(label ?? panel)?.focus({ preventScroll: true });
		return () => {
			if (anchor?.isConnected) anchor.focus({ preventScroll: true });
		};
	}, [anchor, panelRef]);

	return createPortal(
		<div
			ref={panelRef}
			className="footer-slot-popover"
			style={style}
			role="dialog"
			aria-modal="false"
			tabIndex={-1}
			data-pi-popover="footer-slot"
		>
			<div ref={bodyRef} className="footer-slot-popover-body" />
		</div>,
		document.body,
	);
}

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { FiCheck, FiCode, FiCopy, FiDownload, FiMaximize2, FiMinimize, FiZoomIn, FiZoomOut } from "react-icons/fi";
import { useT } from "../i18n";
import { useCopyFeedback } from "../use-copy-feedback";
import { THEME_CHANGE_EVENT } from "../theme";
import { downloadDiagramSvg, renderMermaidDiagram, type MermaidRender } from "../mermaid-render";
import {
	clampDiagramView,
	diagramScalePercent,
	fitDiagramView,
	stepDiagramScale,
	wheelZoomFactor,
	zoomDiagramAt,
	type DiagramSize,
	type DiagramView,
} from "./mermaid";
import { Modal } from "./Modal";
import { CopyButton } from "./copy-button";

const INLINE_MAX_HEIGHT = 420;
const INLINE_MIN_HEIGHT = 132;

const OVERLAY_MAX_SCALE = 2;

export function MermaidBlock({ code }: { code: string }) {
	const t = useT();
	const [render, setRender] = useState<MermaidRender | null>(null);
	const [error, setError] = useState("");
	const [expanded, setExpanded] = useState(false);
	const requestSeq = useRef(0);

	useEffect(() => {
		const request = ++requestSeq.current;
		setRender(null);
		setError("");
		renderMermaidDiagram(code)
			.then((next) => {
				if (request === requestSeq.current) setRender(next);
			})
			.catch((err: unknown) => {
				if (request === requestSeq.current) setError(err instanceof Error ? err.message : String(err));
			});
	}, [code]);

	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | null = null;
		const onThemeChange = () => {
			if (timer) clearTimeout(timer);
			timer = setTimeout(() => {
				timer = null;
				const request = ++requestSeq.current;
				renderMermaidDiagram(code)
					.then((next) => {
						if (request === requestSeq.current) setRender(next);
					})
					.catch((err: unknown) => {
						console.error("[mermaid] theme re-render failed:", err);
					});
			}, 120);
		};
		window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
		return () => {
			if (timer) clearTimeout(timer);
			window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
		};
	}, [code]);

	if (error) {
		return (
			<div className="mermaid-block mermaid-block-error">
				<div className="mermaid-note">{t("mermaidRenderFailed")}</div>
				<div className="codeblock">
					<CopyButton text={code} />
					<pre>
						<code>{code}</code>
					</pre>
				</div>
			</div>
		);
	}

	if (!render) {
		return (
			<div className="mermaid-block mermaid-block-loading">
				<div className="mermaid-note">{t("mermaidRendering")}</div>
			</div>
		);
	}

	return (
		<div
			className="mermaid-block"
			data-mermaid-dark={render.dark ? "true" : undefined}
			role="group"
			aria-label={t("mermaidDiagram")}
		>
			<MermaidCanvas code={code} render={render} onExpand={() => setExpanded(true)} />
			{expanded && (
				<Modal
					open
					onClose={() => setExpanded(false)}
					className={render.dark ? "mermaid-modal mermaid-modal-dark" : "mermaid-modal"}
					title={t("mermaidDiagram")}
				>
					<MermaidCanvas code={code} render={render} overlay />
				</Modal>
			)}
		</div>
	);
}

function CanvasButton({
	tip,
	onClick,
	disabled,
	children,
}: {
	tip: string;
	onClick: () => void;
	disabled?: boolean;
	children: ReactNode;
}) {
	return (
		<button type="button" className="mermaid-btn" data-tip={tip} aria-label={tip} disabled={disabled} onClick={onClick}>
			{children}
		</button>
	);
}

function MermaidCanvas({
	code,
	render,
	overlay = false,
	onExpand,
}: {
	code: string;
	render: MermaidRender;
	overlay?: boolean;
	onExpand?: () => void;
}) {
	const t = useT();
	const [manual, setManual] = useState<DiagramView | null>(null);
	const [box, setBox] = useState<DiagramSize>({ width: 0, height: 0 });
	const [dragging, setDragging] = useState(false);
	const [sourceOpen, setSourceOpen] = useState(false);
	const { copied, copy } = useCopyFeedback({ duration: 1200 });

	const viewportRef = useRef<HTMLDivElement>(null);
	const viewRef = useRef<DiagramView>({ scale: 1, x: 0, y: 0 });
	const boxRef = useRef<DiagramSize>({ width: 0, height: 0 });
	const dragRef = useRef<{
		pointerId: number;
		startX: number;
		startY: number;
		originX: number;
		originY: number;
	} | null>(null);
	const pinchRef = useRef<{ distance: number; center: { x: number; y: number }; view: DiagramView } | null>(null);
	const pointersRef = useRef(new Map<number, { x: number; y: number }>());

	const natural = render.size;

	const maxFit = overlay ? OVERLAY_MAX_SCALE : 1;

	useLayoutEffect(() => {
		const el = viewportRef.current;
		if (!el) return;
		const measure = () => {
			const rect = el.getBoundingClientRect();
			const width = rect.width;
			const height = rect.height;
			setBox((prev) =>
				Math.abs(prev.width - width) < 0.5 && Math.abs(prev.height - height) < 0.5 ? prev : { width, height },
			);
		};
		measure();
		if (typeof ResizeObserver === "undefined") {
			window.addEventListener("resize", measure);
			return () => window.removeEventListener("resize", measure);
		}
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);

	const widthFit = natural && box.width > 0 ? Math.min(box.width / natural.width, 1) : 1;
	const inlineHeight = natural
		? Math.min(INLINE_MAX_HEIGHT, Math.max(INLINE_MIN_HEIGHT, natural.height * widthFit))
		: INLINE_MIN_HEIGHT;

	const fit = useMemo(
		() => (natural && box.width > 0 ? fitDiagramView(natural, box, maxFit) : null),
		[natural, box, maxFit],
	);
	const view = useMemo(
		() => (manual && natural ? clampDiagramView(manual, natural, box) : (fit ?? { scale: 1, x: 0, y: 0 })),
		[manual, natural, box, fit],
	);
	viewRef.current = view;
	boxRef.current = box;

	const applyView = useCallback(
		(next: DiagramView) => {
			if (!natural) return;
			setManual(clampDiagramView(next, natural, boxRef.current));
		},
		[natural],
	);

	const zoomByStep = (direction: 1 | -1) => {
		if (!natural) return;
		const current = viewRef.current;
		const target = boxRef.current;
		applyView(
			zoomDiagramAt(current, natural, target, stepDiagramScale(current.scale, direction), {
				x: target.width / 2,
				y: target.height / 2,
			}),
		);
	};

	const resetToActualSize = () => {
		const target = boxRef.current;
		if (!natural) return;
		applyView(zoomDiagramAt(viewRef.current, natural, target, 1, { x: target.width / 2, y: target.height / 2 }));
	};

	useEffect(() => {
		const el = viewportRef.current;
		if (!el || !natural) return;
		const onWheel = (event: WheelEvent) => {
			if (!overlay && !(event.ctrlKey || event.metaKey)) return;
			event.preventDefault();
			const rect = el.getBoundingClientRect();
			const factor = wheelZoomFactor(event.deltaY, event.deltaMode);
			setManual(
				zoomDiagramAt(viewRef.current, natural, boxRef.current, viewRef.current.scale * factor, {
					x: event.clientX - rect.left,
					y: event.clientY - rect.top,
				}),
			);
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	}, [natural, overlay]);

	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (!natural) return;
		if (event.pointerType === "mouse" && event.button !== 0) return;
		const el = event.currentTarget;
		el.setPointerCapture(event.pointerId);
		const pointers = pointersRef.current;
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

		if (pointers.size === 2) {
			const [a, b] = [...pointers.values()];
			const rect = el.getBoundingClientRect();
			pinchRef.current = {
				distance: Math.hypot(a.x - b.x, a.y - b.y),
				center: { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top },
				view: viewRef.current,
			};
			dragRef.current = null;
			setDragging(true);
			return;
		}

		const current = viewRef.current;
		dragRef.current = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			originX: current.x,
			originY: current.y,
		};
		setDragging(true);
	};

	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const pointers = pointersRef.current;
		if (!pointers.has(event.pointerId) || !natural) return;
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

		const pinch = pinchRef.current;
		if (pinch && pointers.size >= 2) {
			const [a, b] = [...pointers.values()];
			const distance = Math.hypot(a.x - b.x, a.y - b.y);
			if (pinch.distance > 0 && distance > 0) {
				setManual(
					zoomDiagramAt(
						pinch.view,
						natural,
						boxRef.current,
						pinch.view.scale * (distance / pinch.distance),
						pinch.center,
					),
				);
			}
			return;
		}

		const drag = dragRef.current;
		if (!drag || drag.pointerId !== event.pointerId) return;
		applyView({
			scale: viewRef.current.scale,
			x: drag.originX + (event.clientX - drag.startX),
			y: drag.originY + (event.clientY - drag.startY),
		});
	};

	const endPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
		const pointers = pointersRef.current;
		pointers.delete(event.pointerId);
		if (event.currentTarget.hasPointerCapture(event.pointerId)) {
			event.currentTarget.releasePointerCapture(event.pointerId);
		}
		if (pointers.size < 2) pinchRef.current = null;
		if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;

		if (pointers.size === 1) {

			const [pointerId, point] = [...pointers.entries()][0];
			const current = viewRef.current;
			dragRef.current = {
				pointerId,
				startX: point.x,
				startY: point.y,
				originX: current.x,
				originY: current.y,
			};
		} else if (pointers.size === 0) {
			setDragging(false);
		}
	};

	const onDoubleClick = () => {
		if (!natural) return;
		if (Math.abs(viewRef.current.scale - 1) < 0.001) {
			setManual(null);
			return;
		}
		resetToActualSize();
	};

	const overflowing = natural
		? natural.width * view.scale > box.width + 0.5 || natural.height * view.scale > box.height + 0.5
		: false;
	const canManipulate = !!natural && box.width > 0;

	return (
		<div className="mermaid-canvas" data-mermaid-dark={render.dark ? "true" : undefined}>
			<div className="mermaid-toolbar">
				<CanvasButton tip={t("imageZoomOut")} onClick={() => zoomByStep(-1)} disabled={!canManipulate}>
					<FiZoomOut />
				</CanvasButton>
				<button
					type="button"
					className="mermaid-btn mermaid-zoom"
					data-tip={t("imageActualSize")}
					aria-label={t("imageActualSize")}
					disabled={!canManipulate}
					onClick={resetToActualSize}
				>
					{diagramScalePercent(view.scale)}%
				</button>
				<CanvasButton tip={t("imageZoomIn")} onClick={() => zoomByStep(1)} disabled={!canManipulate}>
					<FiZoomIn />
				</CanvasButton>
				<CanvasButton tip={t("imageFit")} onClick={() => setManual(null)} disabled={!canManipulate || manual === null}>
					<FiMinimize />
				</CanvasButton>
				<span className="mermaid-toolbar-gap" aria-hidden="true" />
				<CanvasButton
					tip={sourceOpen ? t("mermaidHideSource") : t("mermaidViewSource")}
					onClick={() => setSourceOpen((open) => !open)}
				>
					<FiCode />
				</CanvasButton>
				<CanvasButton tip={t("copy")} onClick={() => void copy(code)}>
					{copied ? <FiCheck /> : <FiCopy />}
				</CanvasButton>
				{overlay ? (
					<CanvasButton tip={t("mermaidDownloadSvg")} onClick={() => downloadDiagramSvg(render.svg)}>
						<FiDownload />
					</CanvasButton>
				) : (
					onExpand && (
						<CanvasButton tip={t("fullscreen")} onClick={onExpand}>
							<FiMaximize2 />
						</CanvasButton>
					)
				)}
			</div>

			<div
				ref={viewportRef}
				className="mermaid-canvas-viewport"
				data-dragging={dragging ? "true" : undefined}
				data-pannable={overflowing ? "true" : undefined}
				style={{
					height: overlay ? undefined : inlineHeight,

					touchAction: overflowing ? "none" : "pan-y",
				}}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={endPointer}
				onPointerCancel={endPointer}
				onDoubleClick={onDoubleClick}
			>
				<div
					className="mermaid-svg"
					style={
						natural
							? {
									width: natural.width,
									height: natural.height,
									transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
								}
							: undefined
					}

					dangerouslySetInnerHTML={{ __html: render.svg }}
				/>
			</div>

			<div className="mermaid-foot">
				{natural && <span className="mermaid-hint">{t(overlay ? "mermaidZoomHint" : "mermaidPanHint")}</span>}
			</div>

			{sourceOpen && (
				<pre className="mermaid-source">
					<code>{code}</code>
				</pre>
			)}
		</div>
	);
}

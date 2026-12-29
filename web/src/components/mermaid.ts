export const MERMAID_FENCE_LANGUAGE = "mermaid";

export function childrenText(children: unknown): string {
	if (typeof children === "string") return children;
	if (Array.isArray(children)) return children.map(childrenText).join("");
	if (children && typeof children === "object" && "props" in children) {
		const props = (children as { props?: { children?: unknown } }).props;
		return childrenText(props?.children);
	}
	return "";
}

export function singleCodeChild(children: unknown): { props?: { className?: unknown } } | null {
	const child = Array.isArray(children) ? children[0] : children;
	if (!child || typeof child !== "object" || !("props" in child)) return null;
	return child as { props?: { className?: unknown } };
}

export function preserveMermaidSvgWidth(svg: string): string {
	const match = svg.match(/<svg\b([^>]*)>/i);
	if (!match) return svg;
	const attrs = match[1];
	const viewBox = attrs.match(/\bviewBox=(['"])([^'"]+)\1/i)?.[2];
	if (!viewBox) return svg;
	const values = viewBox
		.trim()
		.split(/[\s,]+/)
		.map(Number);
	const width = values.length === 4 ? values[2] : Number.NaN;
	if (!Number.isFinite(width) || width <= 0) return svg;

	const existingStyle = attrs.match(/\sstyle=(['"])(.*?)\1/i)?.[2] ?? "";
	const cleanStyle = existingStyle.replace(/(?:^|;)\s*(?:max-)?width\s*:[^;]*/gi, "").replace(/^\s*;|;\s*$/g, "");
	const sizedAttrs = attrs.replace(/\swidth=(['"])[^'"]*\1/i, "").replace(/\sstyle=(['"])(.*?)\1/i, "");
	const style = cleanStyle ? `${cleanStyle}; max-width:none` : "max-width:none";
	return svg.replace(match[0], `<svg${sizedAttrs} width="${width}" style="${style}">`);
}

export function fenceLanguage(children: unknown): string | null {
	const code = singleCodeChild(children);
	const className = code?.props?.className;
	if (typeof className !== "string") return null;
	const m = className.match(/(?:^|\s)language-([A-Za-z0-9_+-]+)(?:\s|$)/);
	return m ? m[1] : null;
}

export interface DiagramSize {
	width: number;
	height: number;
}

export interface DiagramView {
	scale: number;
	x: number;
	y: number;
}

export const DIAGRAM_MIN_SCALE = 0.1;
export const DIAGRAM_MAX_SCALE = 8;

export const DIAGRAM_ZOOM_STEPS = [
	0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8,
] as const;

export function clampDiagramScale(scale: number): number {
	if (!Number.isFinite(scale) || scale <= 0) return 1;
	return Math.min(DIAGRAM_MAX_SCALE, Math.max(DIAGRAM_MIN_SCALE, scale));
}

export function parseMermaidSvgSize(svg: string): DiagramSize | null {
	const match = svg.match(/<svg\b([^>]*)>/i);
	if (!match) return null;
	const attrs = match[1];
	const viewBox = attrs.match(/\bviewBox=(['"])([^'"]+)\1/i)?.[2];
	if (viewBox) {
		const values = viewBox
			.trim()
			.split(/[\s,]+/)
			.map(Number);
		if (values.length === 4 && values[2] > 0 && values[3] > 0) {
			return { width: values[2], height: values[3] };
		}
	}
	const width = Number.parseFloat(attrs.match(/\swidth=(['"])([\d.]+)\1/i)?.[2] ?? "");
	const height = Number.parseFloat(attrs.match(/\sheight=(['"])([\d.]+)\1/i)?.[2] ?? "");
	if (width > 0 && height > 0) return { width, height };
	return null;
}

function isPositiveSize(size: DiagramSize | null | undefined): size is DiagramSize {
	return !!size && Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0;
}

function boundedScale(scale: number, maxScale: number): number {
	return Math.min(Math.max(scale, DIAGRAM_MIN_SCALE), Math.max(DIAGRAM_MIN_SCALE, maxScale));
}

export function fitDiagramView(natural: DiagramSize, box: DiagramSize, maxScale = 1): DiagramView {
	if (!isPositiveSize(natural)) return { scale: 1, x: 0, y: 0 };
	if (!isPositiveSize(box)) return { scale: Math.min(1, maxScale), x: 0, y: 0 };
	const raw = Math.min(box.width / natural.width, box.height / natural.height);
	const scale = boundedScale(Math.min(raw, maxScale), maxScale);
	return centerDiagramView(scale, natural, box);
}

function centerDiagramView(scale: number, natural: DiagramSize, box: DiagramSize): DiagramView {
	return {
		scale,
		x: (box.width - natural.width * scale) / 2,
		y: (box.height - natural.height * scale) / 2,
	};
}

export function clampDiagramView(view: DiagramView, natural: DiagramSize, box: DiagramSize): DiagramView {
	const scale = clampDiagramScale(view.scale);
	const width = natural.width * scale;
	const height = natural.height * scale;
	const x =
		!isPositiveSize(box) || width <= box.width
			? ((box.width || 0) - width) / 2
			: Math.min(0, Math.max(box.width - width, view.x));
	const y =
		!isPositiveSize(box) || height <= box.height
			? ((box.height || 0) - height) / 2
			: Math.min(0, Math.max(box.height - height, view.y));
	return { scale, x, y };
}

export function zoomDiagramAt(
	view: DiagramView,
	natural: DiagramSize,
	box: DiagramSize,
	nextScale: number,
	anchor: { x: number; y: number },
): DiagramView {
	const scale = clampDiagramScale(nextScale);
	const from = view.scale > 0 ? view.scale : 1;
	const ratio = scale / from;
	return clampDiagramView(
		{
			scale,
			x: anchor.x - (anchor.x - view.x) * ratio,
			y: anchor.y - (anchor.y - view.y) * ratio,
		},
		natural,
		box,
	);
}

export function normalizeWheelDelta(deltaY: number, deltaMode = 0): number {
	if (!Number.isFinite(deltaY)) return 0;
	if (deltaMode === 1) return deltaY * 16;
	if (deltaMode === 2) return deltaY * 400;
	return deltaY;
}

export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
	return Math.exp(-normalizeWheelDelta(deltaY, deltaMode) * 0.0022);
}

export function stepDiagramScale(scale: number, direction: 1 | -1): number {
	const current = clampDiagramScale(scale);
	if (direction > 0) {
		return DIAGRAM_ZOOM_STEPS.find((step) => step > current + 1e-6) ?? DIAGRAM_MAX_SCALE;
	}
	for (let i = DIAGRAM_ZOOM_STEPS.length - 1; i >= 0; i--) {
		if (DIAGRAM_ZOOM_STEPS[i] < current - 1e-6) return DIAGRAM_ZOOM_STEPS[i];
	}
	return DIAGRAM_MIN_SCALE;
}

export function diagramScalePercent(scale: number): number {
	return Math.round(clampDiagramScale(scale) * 100);
}

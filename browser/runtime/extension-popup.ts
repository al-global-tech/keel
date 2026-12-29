export interface PopupSize {
	width: number;
	height: number;
}

export interface PopupPoint {
	x: number;
	y: number;
}

export interface PopupArea extends PopupPoint, PopupSize {}

export const POPUP_DEFAULT_SIZE: PopupSize = { width: 400, height: 560 };

export const POPUP_MIN_SIZE: PopupSize = { width: 50, height: 50 };
export const POPUP_MAX_SIZE: PopupSize = { width: 800, height: 600 };

export function clampPopupSize(size: Partial<PopupSize>): PopupSize {
	return {
		width: clampDimension(size.width, POPUP_DEFAULT_SIZE.width, POPUP_MIN_SIZE.width, POPUP_MAX_SIZE.width),
		height: clampDimension(size.height, POPUP_DEFAULT_SIZE.height, POPUP_MIN_SIZE.height, POPUP_MAX_SIZE.height),
	};
}

function clampDimension(value: unknown, fallback: number, min: number, max: number): number {
	const size = Math.round(Number(value));
	if (!Number.isFinite(size) || size <= 0) return fallback;
	return Math.min(Math.max(size, min), max);
}

export function placePopup(size: PopupSize, anchor: PopupPoint, area: PopupArea): PopupPoint {
	const minX = area.x + 8;
	const minY = area.y + 8;
	return {
		x: Math.min(
			Math.max(minX, Math.round(anchor.x) - size.width),
			Math.max(minX, area.x + area.width - size.width - 8),
		),
		y: Math.min(Math.max(minY, Math.round(anchor.y)), Math.max(minY, area.y + area.height - size.height - 8)),
	};
}

export const POPUP_MEASURE_SCRIPT = `(() => {
	const POPUP_MAX_HEIGHT = ${POPUP_MAX_SIZE.height};
	const doc = document.documentElement;
	const body = document.body;
	if (!body) return { width: innerWidth, height: innerHeight };
	const scrollbar = Math.max(0, innerWidth - doc.clientWidth);
	const viewport = { width: doc.clientWidth, height: doc.clientHeight };
	const ORIGIN_GUTTER = 16;
	let left = Infinity;
	let right = 0;
	let bottom = 0;
	for (const node of body.querySelectorAll("*")) {
		if (!(node instanceof Element)) continue;
		const box = node.getBoundingClientRect();
		if (box.width > 0 && Math.abs(box.width - viewport.width) > 1) {
			left = Math.min(left, box.left);
			right = Math.max(right, box.right);
		}
		if (box.height > 0 && Math.abs(box.height - viewport.height) > 1) bottom = Math.max(bottom, box.bottom);
	}
	let width = Math.max(Math.ceil(body.scrollWidth), Math.ceil(body.getBoundingClientRect().width));
	let height = Math.max(Math.ceil(body.scrollHeight), Math.ceil(body.getBoundingClientRect().height));
	if (right) width = Math.min(width, Math.ceil(left <= ORIGIN_GUTTER ? right : right - left));
	if (bottom) height = Math.min(height, Math.ceil(bottom) + 1);
	// 窗口高度就是算出来的内容高度，竖滚动条只会在超过 Chrome 上限（要滚动）时才真的出现；
	// 那时才给宽度让出滚动条，否则窗口会比内容宽出一条
	if (height > POPUP_MAX_HEIGHT) width += scrollbar;
	if (!(width > 0)) width = innerWidth;
	if (!(height > 0)) height = innerHeight;
	return { width, height };
})()`;

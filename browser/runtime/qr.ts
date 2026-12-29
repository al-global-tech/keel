import type { NativeImage } from "electron";
import * as jsqr from "jsqr";

type JsQrOptions = { inversionAttempts?: "dontInvert" | "onlyInvert" | "attemptBoth" | "invertFirst" };
type JsQrDecode = (
	data: Uint8ClampedArray,
	width: number,
	height: number,
	options?: JsQrOptions,
) => {
	data: string;
} | null;

const decodeQrCode: JsQrDecode =
	(jsqr as unknown as { default?: JsQrDecode }).default ?? (jsqr as unknown as JsQrDecode);

export function bgraToRgba(bitmap: Buffer): Uint8ClampedArray {
	const out = new Uint8ClampedArray(new ArrayBuffer(bitmap.length));
	for (let i = 0; i + 3 < bitmap.length; i += 4) {
		out[i] = bitmap[i + 2];
		out[i + 1] = bitmap[i + 1];
		out[i + 2] = bitmap[i];
		out[i + 3] = bitmap[i + 3];
	}
	return out;
}

export function decodeQrBitmap(bitmap: Buffer, width: number, height: number): string | null {
	if (!width || !height || bitmap.length < width * height * 4) return null;
	const result = decodeQrCode(bgraToRgba(bitmap), width, height, { inversionAttempts: "attemptBoth" });
	return result?.data?.trim() || null;
}

export function decodeQrNativeImage(image: NativeImage): string | null {
	if (image.isEmpty()) return null;
	const { width, height } = image.getSize();
	return decodeQrBitmap(image.toBitmap(), width, height);
}

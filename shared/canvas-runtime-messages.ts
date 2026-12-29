import type { CanvasMessage } from "./protocol.js";

export function isCanvasMessage(value: unknown): value is CanvasMessage {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const { key, vars } = value as Record<string, unknown>;
	return (
		typeof key === "string" &&
		key.length > 0 &&
		(vars === undefined ||
			(vars !== null &&
				typeof vars === "object" &&
				!Array.isArray(vars) &&
				Object.values(vars).every(
					(entry) => typeof entry === "string" || (typeof entry === "number" && Number.isFinite(entry)),
				)))
	);
}

export function canvasRuntimeMessage(key: string, vars?: CanvasMessage["vars"]): CanvasMessage {
	return { key: `canvas.runtime.${key}`, ...(vars ? { vars } : {}) };
}

export class CanvasRuntimeError extends Error {
	readonly canvasMessage: CanvasMessage;

	constructor(text: string, key: string, vars?: CanvasMessage["vars"], options?: ErrorOptions) {
		super(text, options);
		this.name = "Error";
		this.canvasMessage = canvasRuntimeMessage(key, vars);
	}
}

export function canvasErrorMessage(error: unknown): CanvasMessage | undefined {
	return error instanceof CanvasRuntimeError ? error.canvasMessage : undefined;
}

export type BrowserShortcutMode = "browser" | "agent" | "split";

export interface ShortcutInput {
	type: string;
	key: string;
	control: boolean;
	meta: boolean;
	shift: boolean;
	alt: boolean;
	isAutoRepeat?: boolean;
}

export interface ShortcutContext {

	agentView: boolean;

	shellView: boolean;
	mode: BrowserShortcutMode;
}

export type WindowShortcut =

	| { action: "reload" }

	| { action: "zoom"; delta: number }

	| { action: "ui-scale"; step: number }

	| { action: "swallow" }
	| { action: "focus-address" }
	| { action: "new-tab" }
	| { action: "close-tab" }
	| { action: "mode"; mode: BrowserShortcutMode };

const MODE_BY_DIGIT: Record<string, BrowserShortcutMode> = { "1": "browser", "2": "agent", "3": "split" };

export function matchWindowShortcut(input: ShortcutInput, context: ShortcutContext): WindowShortcut | null {
	if (input.type !== "keyDown") return null;
	const withCommand = input.control || input.meta;

	if (input.key === "F5" || (withCommand && !input.alt && !input.shift && input.key.toLowerCase() === "r")) {
		return input.isAutoRepeat ? { action: "swallow" } : { action: "reload" };
	}
	if (!withCommand) return null;

	const key = input.key.toLowerCase();

	if (key === "=" || key === "+") return zoom(0.5, context);
	if (key === "-" || key === "_") return zoom(-0.5, context);
	if (key === "0" && !input.shift) return zoom(0, context);

	if (key === "l" || key === "k") return { action: "focus-address" };
	if (key === "t") return { action: "new-tab" };

	if (key === "w" && context.mode !== "agent" && !context.agentView) return { action: "close-tab" };

	if (input.shift && MODE_BY_DIGIT[key]) return { action: "mode", mode: MODE_BY_DIGIT[key] };

	return null;
}

function zoom(delta: number, context: ShortcutContext): WindowShortcut | null {
	if (context.shellView) return { action: "swallow" };

	if (context.agentView) return { action: "ui-scale", step: delta === 0 ? 0 : delta > 0 ? 1 : -1 };
	return { action: "zoom", delta };
}

export const ZOOM_LEVEL_MIN = -2;
export const ZOOM_LEVEL_MAX = 6;

export function clampZoomLevel(level: number): number {
	return Math.min(ZOOM_LEVEL_MAX, Math.max(ZOOM_LEVEL_MIN, Number(level.toFixed(2))));
}

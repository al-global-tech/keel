import type { ServerMessage } from "../../../types";
import { interactionsFrames } from "./interactions";
import { listsFrames } from "./lists";
import { modelsFrames } from "./models";
import { pluginsFrames } from "./plugins";
import { sessionFrames } from "./session";
import { terminalFrames } from "./terminal";
import type { FrameContext, FrameHandlerMap } from "./types";

const handlers: FrameHandlerMap = {
	...sessionFrames,
	...listsFrames,
	...modelsFrames,
	...interactionsFrames,
	...pluginsFrames,
	...terminalFrames,
};

export function dispatchFrame(ctx: FrameContext, msg: ServerMessage): boolean {
	const handler = (handlers as Record<string, unknown>)[msg.type] as
		((context: FrameContext, message: ServerMessage) => void) | undefined;
	if (!handler) return false;
	handler(ctx, msg);
	return true;
}

export function handledFrameCount(): number {
	return Object.keys(handlers).length;
}

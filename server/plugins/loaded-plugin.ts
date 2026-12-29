import type { Request, Response } from "express";
import type { ServerMessage, UiPluginInfo } from "../../shared/protocol.js";
import type { PluginConversationSnapshot, PluginRunEvent } from "../core/runtime/contracts/plugin.js";
import type { ToolPostHandler, ToolPreHandler } from "../plugin-tool-guard.js";
import type { PluginEffectStack } from "./effect-stack.js";

export interface PluginToolEvent {
	phase: "start" | "end";
	toolName: string;
	conversationId?: string;
	toolCallId?: string;
	durationMs?: number;
	isError?: boolean;
}
export interface PluginBgTask {
	id: string;
	label: string;
	stop?: () => void;
	status?: string;
	since: number;
}

export interface LoadedPlugin {
	info: UiPluginInfo;
	deactivate?: () => void;
	effects?: PluginEffectStack;
	toolHandlers: Set<(ev: PluginToolEvent) => void>;
	preGuards?: Set<ToolPreHandler>;
	postGuards?: Set<ToolPostHandler>;
	runHandlers: Set<(ev: PluginRunEvent) => void>;
	convChangeHandlers: Set<() => void>;
	modelChangeHandlers?: Set<(snap: PluginConversationSnapshot) => void>;
	attachHandlers: Set<(clientId: string) => void>;
	cwdHandlers: Set<(cwd: string) => void>;
	httpRoutes: Map<string, (req: Request, res: Response) => void>;
	permsDeclared?: string[];
	permFamilies?: Set<string>;
	strictMode?: boolean;
	legacyWarned?: boolean;
	settingsHandlers: Set<(values: Record<string, unknown>) => void>;
}
export interface GateRecord {
	permsDeclared?: string[];
	permFamilies?: Set<string>;
	strictMode?: boolean;
	legacyWarned?: boolean;
}

export interface Sender {
	cid: () => string | null;
	send: (msg: ServerMessage) => void;
}

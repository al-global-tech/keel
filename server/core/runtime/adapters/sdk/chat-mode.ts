import type { AgentSession, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { ServerLang } from "../../i18n.js";
import type { ReadOnlyCheckContext } from "../../plan-mode.js";
import { withDelegationGate, withPlanModeGate } from "../../tool-guards.js";
import type { OpenedSession } from "./session-opener.js";

export interface ChatModeTranscript {

	readonly manager: unknown;

	reload?(): Promise<void>;
}

export function chatModeTranscriptOf(
	opened: OpenedSession | undefined,

	afterReload?: () => void,
): ChatModeTranscript | undefined {
	const session = opened?.session as unknown as Partial<Pick<AgentSession, "sessionManager" | "reload">> | undefined;
	const manager = session?.sessionManager;
	if (!manager || typeof manager.appendCustomEntry !== "function") return undefined;
	const reload = session?.reload;
	if (typeof reload !== "function") return { manager };
	return {
		manager,
		reload: async () => {
			try {
				await reload.call(session);
			} finally {
				afterReload?.();
			}
		},
	};
}

export interface ChatModeGateOptions {

	planMode(): boolean;

	delegateMode(): boolean;
	getLang(): ServerLang;

	readOnlyContext?: () => Omit<ReadOnlyCheckContext, "toolDef"> | undefined;
}

export function withChatModeGates(tools: readonly unknown[], options: ChatModeGateOptions): unknown[] {
	return tools.map((tool) =>
		withDelegationGate(
			withPlanModeGate(tool as ToolDefinition, options.planMode, options.getLang, options.readOnlyContext),
			options.delegateMode,
			options.getLang,
		),
	);
}

import type { BackgroundPort } from "../../contracts/background.js";
import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { ServerMessage } from "../../../../../shared/protocol.js";
import { BG_TASK_NOTIFICATION_TYPE } from "../../../../../shared/protocol-background.js";
import type { NoteStructured } from "../../contracts/session.js";
import { abortBashCommand } from "./abort-bash.js";
import type { BashKills } from "./bash-kills.js";

export interface BackgroundHandlersOptions {

	background?: () => BackgroundPort | undefined;

	bashKills?: BashKills;

	emit?(msg: ServerMessage): void;

	flushSnapshot?(): void;

	deliverNote?(conversationId: string, text: string, structured?: NoteStructured): Promise<void>;

	activeConversationId?(): string | undefined;
}

export interface BackgroundHandlers {
	listBgServers(): Promise<void>;
	killBackgroundServer(taskId?: string): Promise<boolean>;
	killAllBackgroundServers(): Promise<string[]>;
	startBgScript(script: string, cwd?: string): void;
	restartBgJob(taskId: string): void;
	cleanBackgroundLeftovers(minutesOverride?: number): Promise<string[]>;
	abortBash(conversationId?: string): Promise<void>;

	noteStructured(
		conversationId: string,
		message: { customType: string; text: string; details?: unknown; triggerTurn?: boolean },
	): Promise<void>;
}

export function createBackgroundHandlers(options: BackgroundHandlersOptions): BackgroundHandlers {
	const port = (what: string): BackgroundPort => {
		const target = options.background?.();
		if (!target) throw new CoreEngineNotReadyError(what);
		return target;
	};

	return {
		listBgServers: () => port("listBgServers").listBgServers(),

		killBackgroundServer: (taskId?: string) => port("killBackgroundServer").killBackgroundServer(taskId),
		killAllBackgroundServers: () => port("killAllBackgroundServers").killAllBackgroundServers(),

		startBgScript(script: string, cwd?: string): void {
			port("startBgScript").startBgScript(script, cwd);
		},
		restartBgJob(taskId: string): void {
			port("restartBgJob").restartBgJob(taskId);
		},
		cleanBackgroundLeftovers: (minutesOverride?: number) =>
			port("cleanBackgroundLeftovers").cleanBackgroundLeftovers(minutesOverride),

		abortBash(conversationId?: string): Promise<void> {
			const kills = options.bashKills;
			if (!kills) throw new CoreEngineNotReadyError("abortBash");
			return abortBashCommand(
				kills,
				{
					emit: (msg) => options.emit?.(msg),
					flushSnapshot: () => options.flushSnapshot?.(),
					activeConversationId: () => options.activeConversationId?.(),
					deliverNote: (id, text) => options.deliverNote?.(id, text) ?? Promise.resolve(),
				},
				conversationId,
			);
		},

		noteStructured: (conversationId, message) => {
			const deliver = options.deliverNote;
			if (!deliver) throw new CoreEngineNotReadyError("noteStructured");
			return deliver(conversationId, message.text, {
				customType: message.customType || BG_TASK_NOTIFICATION_TYPE,
				details: message.details,
				...(message.triggerTurn !== undefined ? { triggerTurn: message.triggerTurn } : {}),
			});
		},
	};
}

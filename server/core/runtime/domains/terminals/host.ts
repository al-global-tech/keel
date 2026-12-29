import type { ServerLang } from "../../i18n.js";
import type { ServerMessage } from "../../../../../shared/protocol.js";
import type { TerminalManagerLike } from "../../engine-service.js";
import type { TransportPort } from "../../contracts/ports.js";

export interface TerminalHostInput {

	transport: TransportPort;

	cwdOf: (conversationId: string) => string;

	lang: () => ServerLang;

	createManager(input: {
		emit: (msg: ServerMessage) => void;
		cwd: () => string;
		lang: () => ServerLang;
	}): TerminalManagerLike;
}

export interface TerminalHost {

	managerFor(conversationId: string, cwd: string): TerminalManagerLike;
	disposeConversation(conversationId: string): void;
	disposeAll(): void;
	managers(): string[];
}

export function createTerminalHost(input: TerminalHostInput): TerminalHost {
	const byConversation = new Map<string, TerminalManagerLike>();

	const emitFor =
		(conversationId: string) =>
		(msg: ServerMessage): void => {
			if (input.transport.isClosed()) return;
			if (msg.type === "terminal_output" || msg.type === "terminal_exit" || msg.type === "terminal_list") {
				input.transport.send({ ...msg, conversationId } as ServerMessage);
				return;
			}
			input.transport.send(msg);
		};

	const createManager = (conversationId: string, cwd: string): TerminalManagerLike =>
		input.createManager({
			emit: emitFor(conversationId),
			cwd: () => input.cwdOf(conversationId) || cwd,
			lang: input.lang,
		});

	const killLive = (manager: TerminalManagerLike): void => {
		for (const terminal of manager.list?.() ?? []) {
			if (!terminal.running) continue;
			try {
				manager.kill(terminal.id);
			} catch {

			}
		}
	};

	const disposeConversation = (conversationId: string): void => {
		const manager = byConversation.get(conversationId);
		if (!manager) return;

		byConversation.delete(conversationId);
		killLive(manager);
	};

	return {
		managerFor(conversationId: string, cwd: string): TerminalManagerLike {
			const existing = byConversation.get(conversationId);
			if (existing) return existing;
			const manager = createManager(conversationId, cwd);
			byConversation.set(conversationId, manager);
			return manager;
		},
		disposeConversation,
		disposeAll(): void {
			for (const conversationId of Array.from(byConversation.keys())) disposeConversation(conversationId);
		},
		managers(): string[] {
			return [...byConversation.keys()];
		},
	};
}

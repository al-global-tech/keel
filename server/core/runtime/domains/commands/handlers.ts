import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { SlashCommandsPort } from "../../contracts/commands.js";
import type { TransportPort } from "../../contracts/ports.js";
import type { CommandDef, ServerMessage } from "../../../../../shared/protocol.js";
import { loadCommands, saveCommandsFile, type CommandsPathResolver } from "../../commands-file.js";

export interface CommandHandlersOptions {

	slash?: () => SlashCommandsPort | undefined;

	cwd: string | (() => string);

	transport: TransportPort;

	commandsPathOf: CommandsPathResolver;
}

export interface CommandHandlers {
	pushSlashCommands(): Promise<void>;
	listCommands(): Promise<void>;
	saveCommands(commands: CommandDef[]): Promise<void>;
}

export function createCommandHandlers(options: CommandHandlersOptions): CommandHandlers {
	const send = (msg: ServerMessage): void => {
		if (options.transport.isClosed()) return;
		options.transport.send(msg);
	};
	const notice = (level: "info" | "warning" | "error", text: string, textEn?: string): void =>
		send({ type: "notice", level, text, textEn });
	const cwd = (): string => (typeof options.cwd === "function" ? options.cwd() : options.cwd);
	const port = (what: string): SlashCommandsPort => {
		const slash = options.slash?.();
		if (!slash) throw new CoreEngineNotReadyError(what);
		return slash;
	};

	return {

		pushSlashCommands(): Promise<void> {
			const slash = port("pushSlashCommands");
			return Promise.resolve(slash.push());
		},

		listCommands: async () => {
			const { commands, path, warning, warningEn } = await loadCommands(cwd(), options.commandsPathOf);

			if (warning) notice("warning", warning, warningEn);
			send({ type: "commands", commands, path });
		},

		saveCommands: async (commands) => {
			const { path, error, errorEn } = await saveCommandsFile(cwd(), commands, options.commandsPathOf);
			if (error) {

				notice("error", error, errorEn);
				throw new Error(error);
			}
			send({ type: "commands", commands, path });
			notice("info", `命令已保存：${path}`, `Command saved: ${path}`);
		},
	};
}

import type { ClientTerminalManager } from "../../contracts/terminal.js";

export interface TerminalHandlers {

	getUserTerminalManager(): ClientTerminalManager;
}

export function createTerminalHandlers(): TerminalHandlers {
	return {
		getUserTerminalManager: (): ClientTerminalManager => undefined,
	};
}

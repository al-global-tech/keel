import type { NativeCliConfig, NativeCliStatus } from "../../../../shared/protocol.js";

export interface NativeCliTarget {
	conversationId: string;
	terminalId: string;
	config: NativeCliConfig;

	cwd: string;

	title: string;
}

export interface NativeCliLaunch {
	conversationId: string;
	config: NativeCliConfig;

	cwd: string;
	title: string;
}

export interface NativeCliLaunched {

	terminalId: string;

	cwd: string;

	sessionFile?: string;
}

export interface NativeCliRestore {
	conversationId: string;
	sessionFile: string;
	cwd: string;
}

export interface NativeCliRestored {
	terminalId: string;
	cwd: string;
	config: NativeCliConfig;
	title?: string;
}

export interface NativeCliPort {

	launch(input: NativeCliLaunch): Promise<NativeCliLaunched>;

	restore?(input: NativeCliRestore): Promise<NativeCliRestored | undefined>;

	statusOf(target: NativeCliTarget): NativeCliStatus | undefined;

	detach(target: NativeCliTarget): void;

	reconnect(target: NativeCliTarget): Promise<void>;

	stop(target: NativeCliTarget): Promise<void>;

	applyTitle(target: NativeCliTarget): void;
}

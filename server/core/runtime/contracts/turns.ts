import type { TurnCapableSession } from "./session.js";

export interface TurnEntry {
	id: string;
	type: string;
	parentId?: string | null;
	message?: TurnEntryMessage;
	customType?: string;
	display?: boolean;

	targetId?: string;
	replacement?: unknown;

	summary?: string;

	content?: unknown;

	label?: string;

	timestamp?: number;
}

export interface TurnEntryMessage {
	role?: string;
	content?: unknown;
	toolCallId?: string;
	timestamp?: number;
	customType?: string;
}

export interface TurnAgentMessage {
	role?: string;
	errorMessage?: string;
	stopReason?: string;
}

export interface TurnCustomMessage {
	customType: string;
	content: unknown;
	display: boolean;
	details?: unknown;
}

export interface TurnNavigateOptions {
	summarize?: boolean;

	customInstructions?: string;
	label?: string;
}

export interface TurnNavigateResult {
	cancelled: boolean;
	aborted?: boolean;
	editorText?: string;
}

export interface MessageEditSession extends Omit<TurnCapableSession, "dispose" | "messages"> {
	readonly sessionFile?: string;
	readonly isStreaming?: boolean;
	readonly thinkingLevel?: string;
	abort?(): Promise<void> | void;
	clearQueue?(): { steering: string[]; followUp: string[] };
	setThinkingLevel?(level: string, options?: { persist?: boolean }): void;

	waitForIdle?(): Promise<void>;

	isRetrying?(): boolean;

	sessionToken(): unknown;

	agentMessages(): readonly TurnAgentMessage[];

	contextEntries(): readonly TurnEntry[];

	allEntries?(): readonly TurnEntry[];

	navigateTree?(targetId: string, options?: TurnNavigateOptions): Promise<TurnNavigateResult>;

	branchEntries(): readonly TurnEntry[];
	entry(id: string): TurnEntry | undefined;
	leafId(): string | null;

	uiIds(): ReadonlyMap<string, string>;

	hideEntry(targetId: string): void;
	branch(fromId: string): void;
	resetLeaf(): void;
	appendCustomEntry(customType: string, data?: unknown): void;

	rebuildMessages(): void;
	reload(): Promise<void>;

	restoreSessionFile(sessionFile: string | undefined): void;
	sendCustomMessage(
		message: TurnCustomMessage,
		options?: { triggerTurn?: boolean; deliverAs?: "steer" | "followUp" | "nextTurn" },
	): Promise<void>;
}

import type { NativeCliConfig } from "./protocol-native-cli.js";
import type { EngineId } from "./protocol.js";

export interface SessionSummary {
	engine?: EngineId;
	nativeCli?: NativeCliConfig;
	path: string;
	sessionId?: string;
	cwd?: string;
	name?: string;
	displayName?: string;
	firstMessage: string;
	messageCount: number;

	modified: number;

	editedAt?: number;
	source?: "web" | "tui";
	pinned?: boolean;
	unread?: boolean;
	parentSessionPath?: string;

	subagentParentSessionFile?: string;
	subagentParentSessionId?: string;
	subagentDepth?: number;

	channel?: string;
}

export interface MessageAnchor {
	role: string;
	timestamp: number;
}

export interface SessionSearchResult extends SessionSummary {
	anchors: MessageAnchor[];
}

export interface SandboxInfo {
	id: string;
	name: string;
	path: string;
	sourcePath?: string;
	ephemeral: boolean;
	createdAt: number;
}

export interface SandboxDiffView {
	requestId?: string;
	expectedRevision?: string;
	sandboxId: string;
	path: string;
	sourcePath?: string;
	added: string[];
	modified: string[];
	deleted: string[];
	unchangedCount: number;
	error?: string;
}

export interface LinkedWorktreeEntry {
	path: string;
	branch?: string;
	isCurrent?: boolean;
	isMain?: boolean;
	isDirty?: boolean;
	uncommittedCount?: number;
	aheadCount?: number;
}

export interface WorktreeInfo {
	isLinkedWorktree: boolean;
	currentPath: string;
	branch?: string;
	mainPath: string;
	mainBranch?: string;
	linkedWorktrees: LinkedWorktreeEntry[];
}

export interface ProjectSummary {
	path: string;
	lastUsed: number;
	name?: string;
	sandbox?: SandboxInfo;
}

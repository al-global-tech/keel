import type { SessionCommandErrorCode, SessionCommandResult, SessionKey } from "../../../../shared/session.js";

export interface ResolvedOpenTarget {
	key: SessionKey;
	cwd?: string;
	conversationId?: string;
	sessionFile?: string;
	ownedHere: boolean;
	ownedByCurrentClient: boolean;
	elsewhere?: { owner: string; conversationId: string };
	channelBound?: boolean;
	supportsShared?: boolean;
	supportsTakeover?: boolean;
}

export interface OpenLocalOutcome {
	ok: boolean;
	code?: SessionCommandErrorCode;
	error?: string;
	key: SessionKey;
}

export interface OpenSharedOutcome {
	ok: boolean;
	code?: SessionCommandErrorCode;
	error?: string;
	conversationId?: string;
}

export interface TakeoverOutcome {
	ok: boolean;

	alreadyOpen?: boolean;
	code?: SessionCommandErrorCode;
	error?: string;
}

export interface OpenPorts {
	resolveTarget(
		cmd: import("../../../../shared/session.js").OpenSessionCommand,
	): Promise<ResolvedOpenTarget | undefined>;

	closeShared(exceptKey?: SessionKey): Promise<void> | void;
	openLocal(target: ResolvedOpenTarget): Promise<OpenLocalOutcome>;
	openShared(target: ResolvedOpenTarget, readOnly: boolean | undefined): Promise<OpenSharedOutcome>;
	takeover(target: ResolvedOpenTarget): Promise<TakeoverOutcome>;
	isClosed(): boolean;
}

export interface OpenSessionOutcome {
	result: SessionCommandResult;
}

export type ManageOpOutcome = void | { ok?: boolean; code?: SessionCommandErrorCode; error?: string };

export interface ManagePorts {

	resolveAlias?(key: SessionKey): SessionKey | undefined;
	close?(key: SessionKey): Promise<ManageOpOutcome> | ManageOpOutcome;
	delete?(key: SessionKey): Promise<ManageOpOutcome> | ManageOpOutcome;
	rename?(key: SessionKey, name: string): Promise<ManageOpOutcome> | ManageOpOutcome;
	pin?(key: SessionKey, pinned: boolean): Promise<ManageOpOutcome> | ManageOpOutcome;
	persist?(key: SessionKey): Promise<ManageOpOutcome> | ManageOpOutcome;
	detach?(key: SessionKey): Promise<ManageOpOutcome> | ManageOpOutcome;
	dismissFinished?(key: SessionKey | undefined): Promise<ManageOpOutcome> | ManageOpOutcome;
}

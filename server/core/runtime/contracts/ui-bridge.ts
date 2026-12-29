export type UiBridgeCallResult = { ok: true; result?: unknown } | { ok: false; error: string };

export interface UiPageCallRequest {
	op: string;
	args?: Record<string, unknown>;
	target?: string;
	timeoutMs?: number;
}

export interface UiPhoneCallRequest {
	op: string;
	args?: Record<string, unknown>;
	timeoutMs?: number;
}

export type UiDialogKind = "select" | "confirm" | "input";

export type UiDialogValue = string | boolean | null;

export interface UiDialogCode {
	content: string;
	language?: string;
	hasRisk?: boolean;
}

export interface UiDialogOpenOptions {
	code?: UiDialogCode;
}

export interface UiOverlayHandle {
	hide(): void;
	setHidden(hidden: boolean): void;
	isHidden(): boolean;
	focus(): void;
	unfocus(): void;
	isFocused(): boolean;
}

export interface UiOverlaySink {
	feedInput(data: string): void;
	resize(cols: number, rows: number): void;
	cancel(): void;
}

export interface UiDialogSurface {

	open(
		kind: UiDialogKind,
		title: string,
		args: readonly unknown[],
		options?: UiDialogOpenOptions,
	): Promise<UiDialogValue>;

	resolve(id: number, value: UiDialogValue): void;

	cancelAll(): number;
	pending(): readonly { id: number; kind: UiDialogKind }[];
}

export interface UiOverlaySurface {

	register(sink: UiOverlaySink): number;

	remove(id: number): boolean;
	input(id: number, data: string): void;
	resize(id: number, cols: number, rows: number): void;
	cancel(id: number): void;

	cancelAll(): number;
	size(): number;
}

export interface UiCliInstallResult {
	ok: boolean;

	code: number | null;

	output: string;
}

export interface UiCliProbe {
	piConfigured: boolean;
	piAgentInstalled: boolean;
}

export interface UiBridgePort {
	readonly dialogs: UiDialogSurface;
	readonly overlays: UiOverlaySurface;

	uiContextFor(conversationId?: string): unknown;

	refresh?(): void;

	syncCurrent?(): void;

	releaseConversation?(conversationId: string): void;

	transferConversation?(from: string, to: string): void;

	dispose?(): void;
	installCli(): Promise<UiCliInstallResult>;
	probe(): UiCliProbe;
}

export const SHELL_ERROR_KEYS = {
	network: "updateDesktopErrNetwork",
	feed: "updateDesktopErrFeed",
	permission: "updateDesktopErrPermission",
	disk: "updateDesktopErrDisk",
	signature: "updateDesktopErrSignature",
	unknown: "updateDesktopErrUnknown",
} as const;

export const RUNTIME_ERROR_KEYS = {
	network: "updateDesktopErrNetwork",
	feed: "updateDesktopErrFeed",
	permission: "updateDesktopErrPermission",
	disk: "updateDesktopErrDisk",
	signature: "updateDesktopErrSignature",
	manifest: "updateDesktopRuntimeErrManifest",
	unsupported: "updateDesktopRuntimeErrUnsupported",
	corrupt: "updateDesktopRuntimeErrCorrupt",
	busy: "updateDesktopRuntimeErrBusy",
	health: "updateDesktopRuntimeErrHealth",
	unknown: "updateDesktopErrUnknown",
} as const;

export type ShellErrorKey = (typeof SHELL_ERROR_KEYS)[keyof typeof SHELL_ERROR_KEYS];
export type RuntimeErrorKey = (typeof RUNTIME_ERROR_KEYS)[keyof typeof RUNTIME_ERROR_KEYS];

export function shellErrorKey(code: string | null | undefined): ShellErrorKey {
	return (SHELL_ERROR_KEYS as Record<string, ShellErrorKey>)[code ?? "unknown"] ?? "updateDesktopErrUnknown";
}

export function runtimeErrorKey(code: string | null | undefined): RuntimeErrorKey {
	return (RUNTIME_ERROR_KEYS as Record<string, RuntimeErrorKey>)[code ?? "unknown"] ?? "updateDesktopErrUnknown";
}

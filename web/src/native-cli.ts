import type { NativeCliConversation } from "./types";

export function isNativeCliRemoteCwd(cwd: string): boolean {
	return /^ssh:\/\//i.test(cwd.trim());
}

export function nativeCliArgumentLines(text: string): string[] {
	return text.split(/\r?\n/).filter((line) => line.length > 0);
}

export type NativeCliRowState = "busy" | "waiting" | "ended" | "idle";

export function nativeCliRowState(
	nativeCli?: Pick<NativeCliConversation, "status">,
	error?: string,
): NativeCliRowState {
	const status = nativeCli?.status;
	const phase = status?.phase;
	if (!phase) return nativeCli && !error ? "busy" : "ended";
	if (phase === "exited" || phase === "disconnected" || phase === "error") return "ended";
	if (phase === "starting") return "busy";
	if (phase === "waiting_input" || phase === "waiting_approval") return "waiting";
	const activity = status?.activity;
	if (activity === "idle") return "idle";
	if (activity === "waiting_input" || activity === "waiting_approval") return "waiting";
	if (activity === "working" || phase === "working") return "busy";
	return status?.nativeEvents === false ? "busy" : "idle";
}

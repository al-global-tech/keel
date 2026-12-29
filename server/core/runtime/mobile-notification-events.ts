export interface MobileNotificationEvent {
	eventId: string;
	kind: "done" | "error" | "question" | "approval" | "subagentDone";
	clientId: string;
	sessionId: string;
	conversationId?: string;

	deviceId?: string;
	deviceName?: string;
	occurredAt: number;
}

export type MobileNotificationCallback = (event: MobileNotificationEvent) => void | Promise<void>;

export interface MobileNotificationTurn {
	id: string;
	sessionId: string;
	settled: boolean;
	error: boolean;
	aborted: boolean;
	notified: boolean;
}

export function mobileNotificationOutcome(messages: readonly unknown[]): { error: boolean; aborted: boolean } {
	const assistant = [...messages].reverse().find((message) => (message as { role?: unknown })?.role === "assistant") as
		{ stopReason?: string; errorMessage?: string } | undefined;
	return {
		error: assistant?.stopReason === "error" || !!assistant?.errorMessage,
		aborted: assistant?.stopReason === "aborted",
	};
}

export function deliverMobileNotificationEvent(
	callback: MobileNotificationCallback | undefined,
	event: MobileNotificationEvent,
): void {
	try {
		void Promise.resolve(callback?.(event)).catch(() => {});
	} catch {

	}
}

export interface PhoneCallRequest {
	op: string;
	args?: Record<string, unknown>;
	timeoutMs: number;
}

export type PhoneCallResult = { ok: true; result?: unknown } | { ok: false; error: string };

export type PhoneCallFn = (
	req: PhoneCallRequest,
	signal: { aborted?: boolean },
	conversationId?: string,
) => Promise<PhoneCallResult>;

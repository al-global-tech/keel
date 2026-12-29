export interface PhoneHostResult {
	ok: boolean;
	result?: unknown;
	error?: string;
}

export interface PhoneHostBridge {
	phoneCall?: (opts: { op: string; args?: Record<string, unknown>; timeoutMs?: number }) => Promise<PhoneHostResult>;
}

export function phoneHost(): PhoneHostBridge["phoneCall"] | undefined {
	const bridge = (globalThis as unknown as { __piPhoneHost?: PhoneHostBridge }).__piPhoneHost;
	return typeof bridge?.phoneCall === "function" ? bridge.phoneCall.bind(bridge) : undefined;
}

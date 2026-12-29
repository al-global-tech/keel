import type { Conversation } from "../kernel/conversation/index.js";
import type { PageCallFn } from "../contracts/page.js";
import type { PhoneCallFn } from "../contracts/phone.js";
import type { ClientRuntime } from "./client-runtime.js";

export interface HostCallRouting {
	findRuntime?: (clientId: string) => ClientRuntime | undefined;
	hasClientSocket?: (clientId: string) => boolean;
	fallbackPageCall?: PageCallFn;
	runtime(): ClientRuntime;
}

function ownerRuntime(conv: Conversation, routing: HostCallRouting): ClientRuntime {
	const current = conv.meta.clientId;
	const target = typeof current === "string" && current.length > 0 ? routing.findRuntime?.(current) : undefined;
	return target ?? routing.runtime();
}

export function routePageCall(conv: Conversation, routing: HostCallRouting): PageCallFn {
	return (req, signal) => {
		const target = ownerRuntime(conv, routing);
		if (routing.fallbackPageCall && routing.hasClientSocket && !routing.hasClientSocket(target.clientId)) {
			return routing.fallbackPageCall(req, signal);
		}
		return (
			target.handlers().pageCall?.(req, signal, conv.id) ?? Promise.resolve({ ok: false, error: "pageCall not ready" })
		);
	};
}

export function routePhoneCall(conv: Conversation, routing: HostCallRouting): PhoneCallFn {
	return (req, signal) =>
		ownerRuntime(conv, routing).handlers().phoneCall?.(req, signal, conv.id) ??
		Promise.resolve({ ok: false, error: "phoneCall not ready" });
}

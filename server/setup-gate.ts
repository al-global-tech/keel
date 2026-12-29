import { isLoopbackAddress } from "./server-config.js";
import { hostWithoutPort, isLoopbackHost } from "./host-guard.js";

export function setupGate(
	req: { socket?: { remoteAddress?: string }; headers: Record<string, string | string[] | undefined> },
	res: { status: (c: number) => { end: (m: string) => void } },
	next: () => void,
): void {
	if (!isLoopbackAddress(req.socket?.remoteAddress)) {
		res.status(403).end("setup page is only available from localhost");
		return;
	}
	if (req.headers["x-forwarded-for"] || req.headers["x-real-ip"]) {
		res.status(403).end("setup page cannot be accessed through a reverse proxy");
		return;
	}
	const hostHeader = typeof req.headers.host === "string" ? req.headers.host : "";
	const host = hostWithoutPort(hostHeader);
	if (!host || !isLoopbackHost(host)) {
		res.status(403).end("setup page Host header must be localhost");
		return;
	}
	const origin = typeof req.headers.origin === "string" ? req.headers.origin : "";
	if (origin) {
		try {
			const u = new URL(origin);
			if (!isLoopbackHost(u.hostname)) {
				res.status(403).end("cross-origin setup request rejected");
				return;
			}
		} catch {
			res.status(403).end("invalid origin");
			return;
		}
	}
	const secFetchSite =
		typeof req.headers["sec-fetch-site"] === "string" ? req.headers["sec-fetch-site"].toLowerCase() : "";
	const secFetchMode =
		typeof req.headers["sec-fetch-mode"] === "string" ? req.headers["sec-fetch-mode"].toLowerCase() : "";
	if (secFetchSite === "cross-site" && secFetchMode !== "navigate") {
		res.status(403).end("cross-site request to setup rejected");
		return;
	}
	next();
}

export const TERMINAL_QUERY_REQUEST_RE =
	/(?:\x1b\[(?:[>=]?0?c|\??6n|5n|\??\d+\$p|1[4-9]t|>0?q)|\x1b\](?:1[0-2]|4;\d+);\?(?:\x07|\x1b\\))+/g;

export function stripTerminalQueryRequests(data: string): string {
	return data.replace(TERMINAL_QUERY_REQUEST_RE, "");
}

export const TERMINAL_QUERY_RESPONSE_RE =
	/^(?:\x1b\[(?:\??|>|<)?\d*(?:;\d+)*(?:\$?y|[cRnIOt])|\x1b\]\d+;[^\x07\x1b]*(?:\x07|\x1b\\))+$/;

export function isTerminalQueryResponse(data: string): boolean {
	return TERMINAL_QUERY_RESPONSE_RE.test(data);
}

export const CONPTY_DA1_REPLY = "\x1b[?1;2c";

const CONPTY_DA1_RE = /\x1b\[0?c/;
const DA1_PARTIAL_TAIL_RE = /\x1b(?:\[0?)?$/;

export function splitConptyDa1(
	pending: string,
	chunk: string,
): { reply: string | null; pass: string; pending: string } {
	const buf = pending + chunk;
	const match = CONPTY_DA1_RE.exec(buf);
	if (!match) {
		const tail = DA1_PARTIAL_TAIL_RE.exec(buf)?.[0] ?? "";
		return {
			reply: null,
			pass: tail ? buf.slice(0, buf.length - tail.length) : buf,
			pending: tail,
		};
	}
	return {
		reply: CONPTY_DA1_REPLY,
		pass: buf.slice(0, match.index) + buf.slice(match.index + match[0].length),
		pending: "",
	};
}

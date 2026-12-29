import type { ServerMessage } from "../../../../shared/protocol.js";

export type PageCallRequest = Omit<Extract<ServerMessage, { type: "page_request" }>, "id" | "type">;

export type PageCallResult = { ok: true; result?: unknown } | { ok: false; error: string };

export type PageCallFn = (req: PageCallRequest, signal: { aborted?: boolean }) => Promise<PageCallResult>;

import type { Express, Request, Response } from "express";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { modelSessionId } from "./model-session.js";
import { QuickAskError, type QuickAskConversationSnapshot } from "./quick-ask-context.js";

export const RECAP_TIMEOUT_MS = 20_000;
export const RECAP_MAX_TOKENS = 400;
export const RECAP_MAX_SEGMENT_CHARS = 120;
export const RECAP_MAX_TEXT_CHARS = 240;
export const RECAP_MAX_TURNS = 8;
export const RECAP_MAX_MESSAGE_CHARS = 1_200;
export const RECAP_MAX_FIRST_CHARS = 600;
export const RECAP_MAX_TOTAL_CHARS = 6_000;

export interface RecapSegments {
	goal: string;
	now: string;
	next: string;
}

export interface RecapRequest {
	conversationId?: string;
	sessionFile?: string;
	clientId?: string;
	model: string;
}

export interface RecapResult {
	text: string;
	segments: RecapSegments | null;
	model: string;
	key: string;
	turns: number;
}

export class RecapError extends Error {
	constructor(
		public readonly status: number,
		message: string,
	) {
		super(message);
	}
}

const SYSTEM_PROMPT = [
	"You write the recap of a long coding-assistant conversation for the chat UI.",
	'Reply with only this JSON object: {"goal":"...","now":"...","next":"..."}',
	"- goal: the overall objective of the conversation.",
	"- now: what has been done and where it stands right now.",
	'- next: the immediate next step; use "-" when it is genuinely unknown.',
	"Rules: use the same language as the conversation; one sentence per field; no line breaks,",
	"no markdown, no code fences, no extra keys, no quoting of the whole answer.",
].join("\n");

function flatten(value: string): string {
	return value
		.replace(/\r\n?/g, " ")
		.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

export function sanitizeRecapLine(value: string, limit: number): string {
	const flat = flatten(value);
	if (flat.length <= limit) return flat;
	return `${flat.slice(0, Math.max(1, limit - 1)).trimEnd()}…`;
}

export function parseRecapRequest(body: unknown): RecapRequest {
	if (!body || typeof body !== "object" || Array.isArray(body)) throw new RecapError(400, "Expected an object");
	const value = body as Record<string, unknown>;
	const allowed = new Set(["conversationId", "sessionFile", "clientId", "model"]);
	if (Object.keys(value).some((key) => !allowed.has(key))) throw new RecapError(400, "Unexpected request field");
	const ref = (key: string, max: number): string | undefined => {
		const raw = value[key];
		if (raw === undefined) return undefined;
		if (typeof raw !== "string" || !raw.trim() || raw.length > max || raw.includes("\0"))
			throw new RecapError(400, `Invalid ${key}`);
		return raw.trim();
	};
	const conversationId = ref("conversationId", 512);
	const sessionFile = ref("sessionFile", 1_024);
	const clientId = ref("clientId", 256);
	if (!conversationId && !sessionFile) throw new RecapError(400, "conversationId or sessionFile is required");
	const model = ref("model", 256);
	if (!model || !/^[^\s/]+\/\S+$/.test(model)) throw new RecapError(400, "model must be provider/id");
	return {
		...(conversationId ? { conversationId } : {}),
		...(sessionFile ? { sessionFile } : {}),
		...(clientId ? { clientId } : {}),
		model,
	};
}

export function buildRecapTranscript(snapshot: Pick<QuickAskConversationSnapshot, "name" | "messages">): {
	transcript: string;
	turns: number;
} {
	const rows = snapshot.messages.filter((message) => message.content.trim());
	const turns = rows.filter((message) => message.role === "user").length;
	const firstUser = rows.find((message) => message.role === "user");
	const tail = rows.slice(-RECAP_MAX_TURNS * 2);
	const blocks: string[] = [];
	let budget = RECAP_MAX_TOTAL_CHARS;
	for (let index = tail.length - 1; index >= 0; index--) {
		const message = tail[index];
		if (!message) continue;
		const text = message.content.replace(/\s+/g, " ").trim().slice(0, RECAP_MAX_MESSAGE_CHARS);
		const block = `${message.role === "user" ? "User" : "Assistant"}: ${text}`;
		if (block.length > budget) break;
		budget -= block.length;
		blocks.unshift(block);
	}
	const head = firstUser
		? `Conversation title: ${snapshot.name || "(untitled)"}\nOpening request: ${firstUser.content.replace(/\s+/g, " ").trim().slice(0, RECAP_MAX_FIRST_CHARS)}\n\n`
		: "";
	return { transcript: `${head}Recent turns (oldest first):\n${blocks.join("\n")}`, turns };
}

export function parseRecapOutput(raw: string): { text: string; segments: RecapSegments | null } {

	const flat = flatten(raw);
	const start = flat.indexOf("{");
	const end = flat.lastIndexOf("}");
	if (start >= 0 && end > start) {
		try {
			const parsed = JSON.parse(flat.slice(start, end + 1)) as Record<string, unknown>;
			const goal = typeof parsed.goal === "string" ? sanitizeRecapLine(parsed.goal, RECAP_MAX_SEGMENT_CHARS) : "";
			const now = typeof parsed.now === "string" ? sanitizeRecapLine(parsed.now, RECAP_MAX_SEGMENT_CHARS) : "";
			const next = typeof parsed.next === "string" ? sanitizeRecapLine(parsed.next, RECAP_MAX_SEGMENT_CHARS) : "";
			if (goal && now) {
				const segments = { goal, now, next: next === "-" ? "" : next };
				return { text: sanitizeRecapLine(`${goal} ${now}`, RECAP_MAX_TEXT_CHARS), segments };
			}
		} catch {

		}
	}
	if (!flat) throw new RecapError(502, "Recap model returned no text");
	return { text: sanitizeRecapLine(flat, RECAP_MAX_TEXT_CHARS), segments: null };
}

export interface RecapDependencies {
	getRuntime: (signal: AbortSignal) => Promise<ModelRuntime>;
	readConversation: (
		source: { kind: "conversation"; conversationId?: string; sessionFile?: string },
		clientId: string | undefined,
		signal: AbortSignal,
	) => Promise<QuickAskConversationSnapshot | undefined>;
	timeoutMs?: number;
}

export async function generateRecap(
	request: RecapRequest,
	runtime: ModelRuntime,
	snapshot: QuickAskConversationSnapshot,
	signal: AbortSignal,
): Promise<RecapResult> {
	const slash = request.model.indexOf("/");
	const model = runtime.getModel(request.model.slice(0, slash), request.model.slice(slash + 1));
	if (!model) throw new RecapError(400, `Model not found: ${request.model}`);
	const key = snapshot.path || request.sessionFile || request.conversationId || snapshot.name;
	const { transcript, turns } = buildRecapTranscript(snapshot);

	if (turns === 0) throw new RecapError(404, "Conversation has no user or assistant text yet");
	const result = await runtime.completeSimple(
		model,
		{
			systemPrompt: SYSTEM_PROMPT,
			messages: [
				{
					role: "user",
					content: [{ type: "text", text: `${transcript}\n\nWrite the recap of this conversation as JSON.` }],
					timestamp: Date.now(),
				},
			],
		},
		{ signal, maxTokens: RECAP_MAX_TOKENS, sessionId: modelSessionId(key) },
	);
	signal.throwIfAborted();
	if (result.stopReason === "error" || result.stopReason === "aborted")
		throw new RecapError(502, result.errorMessage || "Recap generation failed");
	const raw = result.content
		.filter((part) => part.type === "text")
		.map((part) => part.text)
		.join("\n");
	return { ...parseRecapOutput(raw), model: `${model.provider}/${model.id}`, key, turns };
}

export function registerRecapRoutes(app: Express, deps: RecapDependencies): void {
	app.post("/api/recap", async (req: Request, res: Response) => {
		let request: RecapRequest;
		try {
			request = parseRecapRequest(req.body);
		} catch (error) {
			res.status(error instanceof RecapError ? error.status : 400).json({ error: (error as Error).message });
			return;
		}

		const controller = new AbortController();
		const onDisconnect = () => {
			if (!res.writableEnded) controller.abort(new RecapError(499, "Request cancelled"));
		};
		req.once("aborted", onDisconnect);
		res.once("close", onDisconnect);
		let rejectAbort!: (error: unknown) => void;
		const interrupted = new Promise<never>((_resolve, reject) => {
			rejectAbort = reject;
		});
		const onAbort = () => rejectAbort(controller.signal.reason);
		controller.signal.addEventListener("abort", onAbort, { once: true });
		const timer = setTimeout(
			() => controller.abort(new RecapError(504, "Recap generation timed out")),
			deps.timeoutMs ?? RECAP_TIMEOUT_MS,
		);
		timer.unref();

		try {
			const run = async () => {
				const snapshot = await deps.readConversation(
					{
						kind: "conversation",
						...(request.conversationId ? { conversationId: request.conversationId } : {}),
						...(request.sessionFile ? { sessionFile: request.sessionFile } : {}),
					},
					request.clientId,
					controller.signal,
				);
				if (!snapshot) throw new RecapError(404, "Conversation not found");
				return generateRecap(request, await deps.getRuntime(controller.signal), snapshot, controller.signal);
			};
			const result = await Promise.race([run(), interrupted]);
			if (!res.destroyed && !res.writableEnded) res.json(result);
		} catch (error) {
			if (!res.destroyed && !res.writableEnded) {
				const status =
					error instanceof RecapError || error instanceof QuickAskError
						? error.status
						: /no user\/assistant text/i.test(error instanceof Error ? error.message : "")
							? 404
							: 502;
				const message = error instanceof Error ? error.message : "Recap failed";
				if (status !== 499) console.warn("[recap] failed:", message);
				res.status(status).json({ error: message });
			}
		} finally {
			clearTimeout(timer);
			req.off("aborted", onDisconnect);
			res.off("close", onDisconnect);
			controller.signal.removeEventListener("abort", onAbort);
		}
	});
}

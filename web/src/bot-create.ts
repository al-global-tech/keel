import { appSend } from "./app-globals";
import { DEVICE_GROUPS_CHANGED, DeviceGroupRequestError, deviceGroupRequest } from "./components/DeviceGroupSection";
import { requestNewChat } from "./new-chat-request";
import type { ClientMessage } from "./types";

export interface BotDraftResult {
	id: string;
	name: string;
	description?: string;
	rationale?: string;
}

export const BOT_DRAFT_REQUEST_MAX = 2000;

const FALLBACK_BOT_DRAFT_PROMPT = [
	"Design and draft an AI agent (Bot) for the following request:",
	"{{request}}",
	"",
	'Call the agent_bot tool (op="draft") to generate the agent draft.',
].join("\n");

export function buildBotDraftPrompt(template: string, defaultTemplate: string, request: string): string {
	const cleanRequest = request.trim();
	const base = template.trim() || defaultTemplate.trim() || FALLBACK_BOT_DRAFT_PROMPT;
	if (base.includes("{{request}}") || base.includes("{{input}}")) {
		return base.replaceAll("{{request}}", cleanRequest).replaceAll("{{input}}", cleanRequest);
	}
	return cleanRequest ? `${base}\n\n${cleanRequest}` : base;
}

export async function startBotDraftChat(
	request: string,
	opts?: {
		promptTemplate?: string;
		defaultTemplate?: string;
		cwd?: string | null;
		send?: (message: ClientMessage) => boolean;
	},
): Promise<string> {
	const sentence = request.trim();
	if (!sentence) {
		throw new DeviceGroupRequestError(400, "DRAFT_REQUEST_EMPTY", "Describe the Bot in one sentence first");
	}
	if (sentence.length > BOT_DRAFT_REQUEST_MAX) {
		throw new DeviceGroupRequestError(400, "DRAFT_REQUEST_TOO_LONG", "Describe the Bot in 2000 characters or less");
	}
	const send = opts?.send ?? appSend;
	const conversationId = await requestNewChat(send, 8000, opts?.cwd ?? undefined);
	if (!conversationId) {
		throw new DeviceGroupRequestError(502, "DRAFT_FAILED", "Failed to start a new conversation");
	}
	const text = buildBotDraftPrompt(opts?.promptTemplate ?? "", opts?.defaultTemplate ?? "", sentence);
	if (!send({ type: "prompt", text, targetConversationId: conversationId })) {
		throw new DeviceGroupRequestError(502, "DRAFT_FAILED", "Failed to send prompt");
	}
	return conversationId;
}

export async function createBotDraft(
	request: string,
	signal?: AbortSignal,
	cwd?: string | null,
): Promise<BotDraftResult> {
	const data = await deviceGroupRequest<{ draft?: BotDraftResult }>(
		"bot-drafts",
		signal ?? new AbortController().signal,
		{ request, ...(cwd ? { cwd } : {}) },
	);
	const draft = data?.draft;
	if (!draft?.id) throw new Error("Bot draft response is missing draft.id");

	window.dispatchEvent(new CustomEvent(DEVICE_GROUPS_CHANGED));
	return draft;
}

const EVENT = "pi-web-ui:bot-create";

export type BotDraftFailure = "no-model" | "unparsable" | "timeout" | "request" | "workspace" | "failed";

export function botDraftFailureKind(error: unknown): BotDraftFailure {
	if (!(error instanceof DeviceGroupRequestError)) return "failed";
	switch (error.code) {
		case "DRAFT_NO_MODEL":
			return "no-model";
		case "DRAFT_UNPARSEABLE":
			return "unparsable";
		case "DRAFT_TIMEOUT":
			return "timeout";
		case "DRAFT_REQUEST_EMPTY":
		case "DRAFT_REQUEST_TOO_LONG":
			return "request";
		case "WORKSPACE_INVALID":
		case "BOT_CWD_INVALID":
			return "workspace";
		default:
			return "failed";
	}
}

export function botDraftFailureText(error: unknown, words: Record<BotDraftFailure, string>): string {
	const kind = botDraftFailureKind(error);
	const detail = error instanceof DeviceGroupRequestError ? error.detail : "";

	const template = words[kind];
	const [head, tail] = template.split("{detail}");
	const status = error instanceof DeviceGroupRequestError ? error.status : 0;
	if (!detail || kind === "no-model" || kind === "request" || kind === "workspace") {
		const plain = head.replace(/[\s:：,，-]+$/, "");

		return status && kind === "failed" ? `${plain}（HTTP ${status}）` : plain;
	}
	return tail === undefined ? head : `${head}${detail}${tail}`;
}

export function requestBotCreate(): void {
	window.dispatchEvent(new Event(EVENT));
}

export function subscribeBotCreateRequest(handler: () => void): () => void {
	window.addEventListener(EVENT, handler);
	return () => window.removeEventListener(EVENT, handler);
}

const AI_DRAFT_EVENT = "pi-web-ui:bot-ai-draft";

export function requestBotAiDraftMode(): void {
	window.dispatchEvent(new CustomEvent(AI_DRAFT_EVENT));
}

export function subscribeBotAiDraftMode(handler: () => void): () => void {
	const listener = () => handler();
	window.addEventListener(AI_DRAFT_EVENT, listener);
	return () => window.removeEventListener(AI_DRAFT_EVENT, listener);
}

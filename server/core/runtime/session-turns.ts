import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { TurnImageContent, TurnPromptDisposition } from "./contracts/session.js";

const retired = new WeakSet<object>();

export class SessionRetiredError extends Error {
	readonly code = "session_retired";

	constructor(detail = "this conversation has been retired") {
		super(`Cannot run a turn: ${detail}. Open the conversation again instead.`);
		this.name = "SessionRetiredError";
	}
}

export function isRetiredSession(session: unknown): boolean {
	return typeof session === "object" && session !== null && retired.has(session);
}

function clearStaleRunnerRef(session: object): void {
	try {
		const ref = (session as { _extensionRunnerRef?: { current?: unknown } })._extensionRunnerRef;
		if (ref && typeof ref === "object") ref.current = undefined;
	} catch {

	}
}

export function retireSession(session: unknown): void {
	if (typeof session !== "object" || session === null) return;
	retired.add(session);
	clearStaleRunnerRef(session);
}

const GUARD_MARK = Symbol.for("pi-web-ui.session-turns.guarded");

export function guardSession<T extends object>(session: T): T {
	if (typeof session !== "object" || session === null) return session;
	const target = session as T & { dispose?: () => unknown } & { [GUARD_MARK]?: true };
	if (target[GUARD_MARK]) return session;
	const original = target.dispose;
	if (typeof original !== "function") return session;
	Object.defineProperty(target, GUARD_MARK, { value: true, enumerable: false, configurable: false });
	target.dispose = function guardedDispose(this: unknown) {
		retireSession(session);
		return (original as () => unknown).call(this);
	};
	return session;
}

function assertTurnable(session: AgentSession | undefined, action: string): asserts session is AgentSession {
	if (!session) throw new SessionRetiredError(`the conversation for "${action}" is gone`);
	if (isRetiredSession(session)) throw new SessionRetiredError(`the conversation for "${action}" was disposed`);
}

export interface PromptSessionOptions {

	deliverAs?: "steer" | "followUp";

	images?: TurnImageContent[];

	onDisposition?(disposition: TurnPromptDisposition): void;

	expandPromptTemplates?: boolean;
}

export function promptSession(
	session: AgentSession | undefined,
	text: string,
	options: PromptSessionOptions = {},
): Promise<void> {
	try {
		assertTurnable(session, "prompt");
	} catch (err) {
		return Promise.reject(err);
	}

	if (typeof session.prompt === "function") {
		return session
			.prompt(text, {
				...(options.images?.length ? { images: options.images } : {}),
				...(options.deliverAs ? { streamingBehavior: options.deliverAs } : {}),
				expandPromptTemplates: options.expandPromptTemplates ?? false,
				source: "rpc",
				...(options.onDisposition ? { preflightResult: options.onDisposition } : {}),
			})
			.then(() => {});
	}
	const content = options.images?.length ? [{ type: "text" as const, text }, ...options.images] : text;
	return options.deliverAs
		? session.sendUserMessage(content, { deliverAs: options.deliverAs })
		: session.sendUserMessage(content);
}

export function steerSession(
	session: AgentSession | undefined,
	text: string,
	images?: TurnImageContent[],
): Promise<void> {
	return promptSession(session, text, { deliverAs: "steer", ...(images ? { images } : {}) });
}

type TurnPromptOptions = Parameters<AgentSession["prompt"]>[1];

export function runTurn(session: AgentSession | undefined, text: string, options?: TurnPromptOptions): Promise<void> {
	try {
		assertTurnable(session, "run");
	} catch (err) {
		return Promise.reject(err);
	}
	return options ? session.prompt(text, options) : session.prompt(text);
}

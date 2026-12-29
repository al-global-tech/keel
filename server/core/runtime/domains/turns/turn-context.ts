import type { TurnContextNote } from "../../contracts/turn-context.js";
import type { TurnCapableSession, TurnInput } from "../../contracts/session.js";

export const TURN_CONTEXT_CUSTOM_TYPE = "turn-context";

function canAppendNote(session: TurnCapableSession): boolean {
	return typeof session.sendCustomMessage === "function";
}

export function deliverTurnContextNote(session: TurnCapableSession, note: TurnContextNote): void {
	if (!canAppendNote(session)) return;
	const send = session.sendCustomMessage;
	if (typeof send !== "function") return;
	void Promise.resolve(
		send.call(
			session,
			{
				customType: TURN_CONTEXT_CUSTOM_TYPE,
				content: [{ type: "text", text: note.text }],

				display: false,
			},
			{ deliverAs: "nextTurn" },
		),
	).catch(() => {

	});
}

export function withTurnContext(text: string, note: TurnContextNote | undefined): string {
	if (!note) return text;
	return `${text}\n\n${note.text}`;
}

export function attachTurnContext(
	session: TurnCapableSession,
	input: string | TurnInput,
	note: TurnContextNote | undefined,
): string | TurnInput {
	if (!note) return input;
	if (canAppendNote(session)) {
		deliverTurnContextNote(session, note);
		return input;
	}
	if (typeof input === "string") return withTurnContext(input, note);
	return { ...input, text: withTurnContext(input.text, note) };
}

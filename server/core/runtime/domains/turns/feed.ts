import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { promptSession, SessionRetiredError } from "../../session-turns.js";
import type {
	TurnCapableSession,
	TurnImageContent,
	TurnInput,
	TurnPromptDisposition,
} from "../../contracts/session.js";

export interface FeedTurnOptions {
	deliverAs?: "steer" | "followUp";
	onDisposition?(disposition: TurnPromptDisposition): void;
}

function textOf(input: string | TurnInput): string {
	return typeof input === "string" ? input : input.text;
}

function imagesOf(input: string | TurnInput): TurnImageContent[] | undefined {
	return typeof input === "string" ? undefined : input.images;
}

export function feedTurn(
	session: TurnCapableSession,
	input: string | TurnInput,
	options: FeedTurnOptions = {},
): Promise<void> {
	return promptSession(session as unknown as AgentSession, textOf(input), {
		expandPromptTemplates: true,
		...(options.deliverAs ? { deliverAs: options.deliverAs } : {}),
		...(imagesOf(input)?.length ? { images: imagesOf(input) } : {}),
		...(options.onDisposition ? { onDisposition: options.onDisposition } : {}),
	});
}

export function feedSteer(
	session: TurnCapableSession,
	input: string | TurnInput,
	options: Pick<FeedTurnOptions, "onDisposition"> = {},
): Promise<void> {
	const images = imagesOf(input);
	return promptSession(session as unknown as AgentSession, textOf(input), {
		deliverAs: "steer",
		...(images?.length ? { images } : {}),
		...(options.onDisposition ? { onDisposition: options.onDisposition } : {}),
	});
}

export function isSessionRetiredError(error: unknown): boolean {
	return error instanceof SessionRetiredError || (error instanceof Error && error.name === "SessionRetiredError");
}

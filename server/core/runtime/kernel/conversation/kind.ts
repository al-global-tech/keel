import type { ConversationKind } from "./types.js";

export function isRunKind(kind: ConversationKind): boolean {
	return kind === "subagent" || kind === "child";
}

export function dispatchedConversationOf(persist: boolean | undefined): {
	kind: ConversationKind;
	ephemeral: boolean;
} {
	return persist === true ? { kind: "child", ephemeral: false } : { kind: "subagent", ephemeral: true };
}

export function isDraftEphemeral(kind: ConversationKind, ephemeral: boolean): boolean {
	return ephemeral && !isRunKind(kind);
}

export type ToolSurface = "transcript-card" | "transcript-event";

export const PRESENT_FILES_TOOL_NAME = "present_files";
export const ASK_USER_QUESTION_TOOL_NAME = "ask_user_question";
export const AGENT_BOT_TOOL_NAME = "agent_bot";

export const TOOL_SURFACES = {
	[PRESENT_FILES_TOOL_NAME]: "transcript-card",
	[ASK_USER_QUESTION_TOOL_NAME]: "transcript-card",
	[AGENT_BOT_TOOL_NAME]: "transcript-card",
} as const satisfies Record<string, ToolSurface>;

export type TranscriptCardToolName = {
	[K in keyof typeof TOOL_SURFACES]: (typeof TOOL_SURFACES)[K] extends "transcript-card" ? K : never;
}[keyof typeof TOOL_SURFACES];

export function isTranscriptCardTool(name: string | null | undefined): boolean {
	return typeof name === "string" && (TOOL_SURFACES as Record<string, ToolSurface>)[name] === "transcript-card";
}

export const TRANSCRIPT_CARD_TOOL_NAMES: readonly TranscriptCardToolName[] = (
	Object.keys(TOOL_SURFACES) as TranscriptCardToolName[]
).filter((name) => TOOL_SURFACES[name] === "transcript-card");

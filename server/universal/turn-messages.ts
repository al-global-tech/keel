import type { UiTextBlock } from "../../shared/protocol.js";
import { stripMarkers } from "../markers/index.js";
import type { ActiveUniversalTurn } from "./turn-plan.js";

export function flushAssistantStretch(turn: ActiveUniversalTurn): void {
	if (turn.streamingText) turn.markerText += turn.streamingText;
	if (turn.streamingMessage) {
		if (turn.streamingText.includes("[[")) {
			for (const block of turn.streamingMessage.content) {
				if (block.type === "text") {
					(block as UiTextBlock).text = stripMarkers((block as UiTextBlock).text);
				}
			}
		}

		turn.streamingMessage.content = turn.streamingMessage.content.filter(
			(block) => !(block.type === "thinking" && !(typeof block.thinking === "string" && block.thinking.trim())),
		);

		if (turn.streamingMessage.content.length > 0) {
			turn.stretchStartId ??= turn.streamingMessage.id;
			turn.conv.messages.push(turn.streamingMessage);
		}
		turn.streamingMessage = null;
	}
	if (turn.pendingToolResults.length > 0) {
		turn.conv.messages.push(...turn.pendingToolResults);
		turn.pendingToolResults = [];
	}
	turn.streamingThinking = "";
	turn.streamingText = "";
	turn.streamingBlockRaw = "";
}

import { makeAskUserQuestionTool } from "../../ask-user-question-tool.js";
import type { QuestionResult } from "../../pending-question.js";
import type { UiQuestion } from "../../../../../shared/protocol.js";

export interface AskUserPort {
	askUser(questions: UiQuestion[], signal: AbortSignal, conversationId?: string): Promise<QuestionResult>;
}

export type AskQuestionTool = ReturnType<typeof makeAskUserQuestionTool>;

export function createAskQuestionTool(input: {
	waiter: AskUserPort;

	conversationId?: string;
}): AskQuestionTool {
	return makeAskUserQuestionTool({ askUser: input.waiter.askUser.bind(input.waiter) }, input.conversationId);
}

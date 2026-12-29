import type { AskUserQuestionItem } from "../../keel-engine/src/index.js";
import type { QuestionAnswer, UiQuestion } from "../../shared/protocol.js";
import type { QuestionResult } from "../pending-question.js";

export const CANCELLED = { answers: {}, cancelled: true } as const;

export function toUiQuestions(questions: readonly AskUserQuestionItem[]): UiQuestion[] {
	return questions.map((question) => ({
		id: question.id,
		question: question.question,
		...(question.header ? { header: question.header } : {}),
		...(question.multiSelect !== undefined ? { multiSelect: question.multiSelect } : {}),
		...(question.options
			? {
					options: question.options.map((option) => ({
						label: option.label,
						...(option.description ? { description: option.description } : {}),
					})),
				}
			: {}),
	}));
}

export function fromQuestionResult(result: QuestionResult | QuestionAnswer[] | undefined): {
	answers: Record<string, string | string[]>;
	cancelled: boolean;
} {
	const items = Array.isArray(result) ? result : [];

	if (!result || !Array.isArray(result) || items.length === 0) return CANCELLED;

	const answers: Record<string, string | string[]> = {};
	for (const item of items) {
		const selected = Array.isArray(item.selected) ? item.selected : [];
		const custom = (item.custom ?? "").trim();
		if (custom) {
			answers[item.id] = selected.length > 0 ? [...selected, custom] : custom;
		} else if (selected.length === 1) {
			answers[item.id] = selected[0]!;
		} else {
			answers[item.id] = selected;
		}
	}
	return { answers, cancelled: false };
}

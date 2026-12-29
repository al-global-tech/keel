import type { Translate } from "../../i18n";

export interface ComposerPlaceholderInput {
	t: Translate;

	groupDevices?: readonly unknown[];
	groupPrimaryBotName?: string;
	connected: boolean;

	questionTakesComposer: boolean;
	goalMode: boolean;
	streaming: boolean;
	botDraftMode: boolean;
	effectivePlanMode: boolean;
	isModEnter: boolean;
	idleProjectName: string;
}

export function composerPlaceholder(input: ComposerPlaceholderInput): string {
	const { t } = input;
	if (input.groupDevices) {
		return input.groupPrimaryBotName
			? t("chatInputGroupPlaceholderWithBot", { name: input.groupPrimaryBotName })
			: t("chatInputGroupPlaceholder");
	}
	if (!input.connected) return t("placeholderConnecting");
	if (input.questionTakesComposer && !input.goalMode) return t("placeholderQuestionSupplement");
	if (input.streaming) return t("placeholderStreaming");
	if (input.botDraftMode) return t("agentBotsCreatePlaceholder");
	if (input.goalMode) return t("goalBarPlaceholder");
	if (input.effectivePlanMode) return t("placeholderPlanMode");
	return input.isModEnter
		? t("placeholderIdleMod", { name: input.idleProjectName })
		: t("placeholderIdle", { name: input.idleProjectName });
}

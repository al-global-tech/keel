import { DeviceGroupRequestError } from "./components/DeviceGroupSection";

export type BotDraftActionFailure = "needs-approval" | "cwd-invalid" | "busy" | "missing" | "failed";

const CODE_KIND: Record<string, BotDraftActionFailure> = {
	DRAFT_NEEDS_APPROVAL: "needs-approval",
	BOT_CWD_INVALID: "cwd-invalid",
	WORKSPACE_INVALID: "cwd-invalid",
	BOT_BUSY: "busy",
	DRAFT_MISSING: "missing",
};

export function botDraftActionFailureKind(error: unknown): BotDraftActionFailure {
	if (!(error instanceof DeviceGroupRequestError)) return "failed";
	return CODE_KIND[error.code] ?? "failed";
}

export function botDraftActionErrorText(error: unknown, words: Record<BotDraftActionFailure, string>): string {
	if (error instanceof DeviceGroupRequestError) {
		if (error.detail) return error.detail;
		const kind = botDraftActionFailureKind(error);
		if (kind !== "failed") return words[kind];
		return error.code ? `${words.failed}（${error.code}）` : words.failed;
	}
	const message = error instanceof Error ? error.message.trim() : "";
	return message ? `${words.failed}：${message}` : words.failed;
}

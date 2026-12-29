import type { ChatModePort } from "./core/runtime/contracts/goals.js";
import type { ChatModeTranscript } from "./core/runtime/adapters/sdk/chat-mode.js";
import type { ChatModeKind } from "./core/runtime/domains/tools/index.js";
import { delegateNoticeText } from "./core/runtime/delegate-mode.js";
import { planModeNoticeText } from "./core/runtime/plan-mode.js";
import type { ServerMessage } from "../shared/protocol.js";
import {
	appendModeEntry,
	modeEntryReceipt,
	MODE_ENTRY_TYPES,
	readDelegateModeFromSession,
	readPlanModeFromSession,
	type ModeReceipt,
} from "./chat-mode-entries.js";

export interface CoreChatModeSinks {
	emit(msg: ServerMessage): void;
	flushSnapshot(): void;

	transcriptOf(conversationId?: string): ChatModeTranscript | undefined;

	ensureTranscript(conversationId?: string): Promise<ChatModeTranscript | undefined>;

	setMode(kind: ChatModeKind, enabled: boolean, conversationId?: string): void;
}

export function createCoreChatModePort(sinks: CoreChatModeSinks): ChatModePort {
	const announce = (receipt: ModeReceipt): void => {
		sinks.emit({ type: "notice", level: receipt.level, text: receipt.text, textEn: receipt.textEn });
	};
	const switchedNotice = (kind: ChatModeKind, enabled: boolean): { text: string; textEn: string } =>
		kind === "plan" ? planModeNoticeText(enabled) : delegateNoticeText(enabled);

	const apply = async (kind: ChatModeKind, enabled: boolean, conversationId?: string): Promise<void> => {

		const transcript = await sinks.ensureTranscript(conversationId).catch(() => undefined);
		const persisted = appendModeEntry(transcript?.manager, MODE_ENTRY_TYPES[kind], { enabled });
		if (!transcript || persisted === "failed") {
			announce(modeEntryReceipt(kind, "failed"));
			sinks.flushSnapshot();
			return;
		}
		sinks.setMode(kind, enabled, conversationId);
		const notice = switchedNotice(kind, enabled);
		announce({ level: "info", text: notice.text, textEn: notice.textEn });
		if (persisted === "transient") announce(modeEntryReceipt(kind, "transient"));
		sinks.flushSnapshot();

		try {
			await transcript.reload?.();
		} catch {}
	};

	return {
		setPlanMode: (enabled: boolean, conversationId?: string) => apply("plan", enabled, conversationId),
		setDelegateMode: (enabled: boolean, conversationId?: string) => apply("delegate", enabled, conversationId),
		restore(conversationId?: string): void {
			const transcript = sinks.transcriptOf(conversationId);
			if (!transcript) return;
			sinks.setMode("plan", readPlanModeFromSession(transcript.manager), conversationId);
			sinks.setMode("delegate", readDelegateModeFromSession(transcript.manager), conversationId);
		},
	};
}

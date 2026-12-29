import type { ChatModeTranscript } from "./core/runtime/adapters/sdk/chat-mode.js";
import type { PresetEntryResult, PresetTranscriptPort } from "./core/runtime/contracts/presets.js";
import { appendModeEntry, MODE_ENTRY_TYPES } from "./chat-mode-entries.js";
import { readPermissionFromSession } from "./permission-preset.js";

export interface CorePresetSinks {

	transcriptOf(conversationId?: string): ChatModeTranscript | undefined;

	ensureTranscript(conversationId?: string): Promise<ChatModeTranscript | undefined>;
}

export function createCorePresetTranscriptPort(sinks: CorePresetSinks): PresetTranscriptPort {
	return {
		async setPermission(preset: string, conversationId?: string): Promise<PresetEntryResult> {
			const transcript = await sinks.ensureTranscript(conversationId).catch(() => undefined);
			if (!transcript) return "failed";
			return appendModeEntry(transcript.manager, MODE_ENTRY_TYPES.permission, { preset });
		},
		readPermission(conversationId?: string): string | undefined {
			const transcript = sinks.transcriptOf(conversationId);
			return transcript ? readPermissionFromSession(transcript.manager) : undefined;
		},
	};
}

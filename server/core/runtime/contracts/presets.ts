import type { UiState } from "../../../../shared/protocol.js";

export type SnapshotAgentPresetView = NonNullable<UiState["agentPreset"]>;

export type PresetEntryResult = "ok" | "transient" | "failed";

export interface PresetTranscriptPort {

	setPermission(preset: string, conversationId?: string): Promise<PresetEntryResult>;

	readPermission?(conversationId?: string): string | undefined;
}

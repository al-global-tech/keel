import type { SnapshotAgentPresetView } from "../../contracts/presets.js";
import { DELEGATE_MODE_BLOCKED_TOOL_NAMES } from "../../delegate-mode.js";
import { PLAN_MODE_BLOCKED_TOOL_NAMES } from "../../plan-mode.js";
import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "../../settings-schema.js";
import type { ActiveToolSet } from "../../../../../shared/tool-catalog.js";
import {
	applyAgentToolsGating,
	effectiveDisabledAgentTools,
	localizedName,
	PI_AGENT_PRESETS,
} from "../../../../../shared/tool-catalog.js";

export const DEFAULT_AGENT_PRESET = "standard";
export const DEFAULT_PERMISSION_PRESET = "workspace-write-never";

interface PresetRecord {

	agentPreset?: string;

	locked?: boolean;

	permission?: string;
}

export class PresetState {
	private readonly byConversation = new Map<string, PresetRecord>();

	agentPresetOf(conversationId: string): string | undefined {
		return this.byConversation.get(conversationId)?.agentPreset;
	}

	lockedOf(conversationId: string): boolean {
		return this.byConversation.get(conversationId)?.locked === true;
	}

	setAgentPreset(conversationId: string, preset: string, locked: boolean): void {
		this.byConversation.set(conversationId, {
			...this.byConversation.get(conversationId),
			agentPreset: preset,
			locked,
		});
	}

	permissionOf(conversationId: string): string | undefined {
		return this.byConversation.get(conversationId)?.permission;
	}

	setPermission(conversationId: string, preset: string | undefined): void {
		if (!preset) return;
		this.byConversation.set(conversationId, { ...this.byConversation.get(conversationId), permission: preset });
	}
}

export function isBlankConversation(input: {
	queued: number;
	messages?: readonly unknown[];
	isStreaming?: boolean;
}): boolean {
	return input.queued === 0 && (input.messages?.length ?? 0) === 0 && input.isStreaming !== true;
}

export function agentPresetViewOf(input: {
	preset: string | undefined;
	locked: boolean;
	lang: string;
}): SnapshotAgentPresetView {
	const id = input.preset ?? DEFAULT_AGENT_PRESET;
	return {
		id,
		name: localizedName(
			PI_AGENT_PRESETS.find((p) => p.id === id),
			input.lang,
			"全功能",
		),
		locked: input.locked,
	};
}

export function permissionPresetOf(input: { preset?: string; settings?: ClientSettings }): string {
	return input.preset ?? input.settings?.defaultPermissionPreset ?? DEFAULT_PERMISSION_PRESET;
}

export function agentPresetOf(input: { preset?: string; settings?: ClientSettings }): string {
	return input.preset ?? input.settings?.defaultAgentPreset ?? DEFAULT_AGENT_PRESET;
}

export function presetGateDisabledTools(input: {
	settings?: ClientSettings;
	planMode?: boolean;
	delegateMode?: boolean;
}): string[] {
	const disabled = new Set(effectiveDisabledAgentTools(input.settings ?? DEFAULT_CLIENT_SETTINGS));
	if (input.planMode) {
		for (const name of PLAN_MODE_BLOCKED_TOOL_NAMES) disabled.add(name);
	} else if (input.delegateMode) {
		for (const name of DELEGATE_MODE_BLOCKED_TOOL_NAMES) disabled.add(name);
	}
	return [...disabled];
}

export function applyAgentPresetGate(input: {
	activeTools: ActiveToolSet;
	preset: string;
	settings?: ClientSettings;
	planMode?: boolean;
	delegateMode?: boolean;
}): string[] {
	applyAgentToolsGating(input.activeTools, presetGateDisabledTools(input), input.preset);
	return input.activeTools.getActiveToolNames();
}

export interface PresetReceipt {
	level: "info" | "warning";
	text: string;
	textEn: string;
}

export function agentPresetSwitchedReceipt(name: string, nameEn: string): PresetReceipt {
	return { level: "info", text: `已切换为「${name}」预设`, textEn: `Switched to preset "${nameEn}"` };
}

export function agentPresetRefusedReceipt(
	reason: "locked" | "unknown" | "no-conversation" | "no-tools",
	detail: string,
	detailEn = detail,
): PresetReceipt {
	if (reason === "locked") {
		return {
			level: "warning",
			text: `会话已开始，预设锁定为「${detail}」（空白会话可切换）`,
			textEn: `Session already started; preset locked to "${detailEn}" (only blank sessions can switch)`,
		};
	}
	if (reason === "unknown") {
		return { level: "warning", text: `未知预设「${detail}」`, textEn: `Unknown preset "${detail}"` };
	}
	if (reason === "no-conversation") {
		return {
			level: "warning",
			text: "没有活动对话，无法切换预设",
			textEn: "No active conversation, so the preset cannot be switched",
		};
	}
	return {
		level: "warning",
		text: `会话还没有可重设的工具集（或提示词重载口），预设未切换：${detail}`,
		textEn: `The conversation has no resettable tool set (or prompt reload hook) yet, so the preset was not switched: ${detail}`,
	};
}

export function permissionPresetSwitchedReceipt(name: string, nameEn: string): PresetReceipt {
	return {
		level: "info",
		text: `当前会话权限已切换为「${name}」`,
		textEn: `Current session permission switched to "${nameEn}"`,
	};
}

export function permissionPresetRefusedReceipt(reason: "unknown" | "no-conversation", detail: string): PresetReceipt {
	if (reason === "unknown") {
		return { level: "warning", text: `未知权限预设「${detail}」`, textEn: `Unknown permission preset "${detail}"` };
	}
	return {
		level: "warning",
		text: "没有活动对话，无法切换权限预设",
		textEn: "No active conversation, so the permission preset cannot be switched",
	};
}

export function permissionPresetEntryReceipt(result: "transient" | "failed"): PresetReceipt {
	if (result === "failed") {
		return {
			level: "warning",
			text: "权限预设没能写入对话记录（切换未生效）：重启或重载后会回到旧值。可重试一次。",
			textEn:
				"permission preset could not be written to the conversation transcript, so the switch did not take effect. Retry, or it will fall back to the old value after a restart.",
		};
	}
	return {
		level: "info",
		text: "权限预设已在本次运行生效；该对话未落盘（临时/内联会话），所以不保存。",
		textEn:
			"Permission preset applies to this run only; this conversation is not persisted (temporary/inline session), so the setting is not saved.",
	};
}

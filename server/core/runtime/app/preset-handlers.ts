import { presetToolHostOf } from "../adapters/sdk/preset-tools.js";
import { CoreEngineNotReadyError } from "../contracts/core-engine-errors.js";
import type { ClientId } from "../contracts/ids.js";
import type { TransportPort } from "../contracts/ports.js";
import type { PresetEntryResult, PresetTranscriptPort, SnapshotAgentPresetView } from "../contracts/presets.js";
import type { TurnCapableSession } from "../contracts/session.js";
import type { SettingsStorePort } from "../contracts/settings-store.js";
import {
	agentPresetOf,
	agentPresetRefusedReceipt,
	agentPresetSwitchedReceipt,
	agentPresetViewOf,
	applyAgentPresetGate,
	isBlankConversation,
	permissionPresetEntryReceipt,
	permissionPresetOf,
	permissionPresetRefusedReceipt,
	permissionPresetSwitchedReceipt,
	type ChatModeState,
	type PresetReceipt,
	type PresetState,
} from "../domains/tools/index.js";
import type { Conversation, ConversationRegistry } from "../kernel/conversation/index.js";
import type { ClientSettings } from "../settings-schema.js";
import { localizedName, PI_AGENT_PRESETS, PI_PERMISSION_OPTIONS } from "../../../../shared/tool-catalog.js";

export interface PresetSessionLookup {
	get(conversationId: string): { session: TurnCapableSession } | undefined;
	ensure(conversation: Conversation): Promise<{ session: TurnCapableSession }>;
}

export interface PresetHandlerRuntime {
	readonly clientId: ClientId;
	readonly options: {
		readonly transport: TransportPort;
		readonly stateStore?: () => SettingsStorePort | undefined;

		readonly sessions?: PresetSessionLookup;
		readonly getLang?: () => string;

		readonly presets?: PresetState;

		readonly chatModes?: ChatModeState;

		readonly presetTranscript?: () => PresetTranscriptPort | undefined;
	};
	readonly registry: ConversationRegistry<Conversation>;

	readonly publisher: { request(): void };
}

export interface PresetHandlers {
	selectAgentPreset(preset: string): Promise<void>;
	setPermissionPreset(preset: string): Promise<void>;
}

export interface ConversationPresetGate {
	activeTools: string[];
	reloadPrompt(): Promise<void>;
}

export function conversationPresetViewOf(input: {
	conversationId: string;
	queued: number;
	session?: TurnCapableSession;
	settings?: ClientSettings;
	presets: PresetState;
	chatModes?: ChatModeState;
	lang: string;
}): { agentPreset: SnapshotAgentPresetView; permission: string } {
	return {
		agentPreset: agentPresetViewOf({
			preset: input.presets.agentPresetOf(input.conversationId),
			locked:
				input.presets.lockedOf(input.conversationId) ||
				!isBlankConversation({
					queued: input.queued,
					messages: input.session?.messages,
					isStreaming: input.session?.isStreaming,
				}),
			lang: input.lang,
		}),
		permission: permissionPresetOf({
			preset: input.presets.permissionOf(input.conversationId),
			settings: input.settings,
		}),
	};
}

export function gateConversationPreset(input: {
	session: TurnCapableSession | undefined;
	preset: string;
	settings?: ClientSettings;
	modes?: { planMode?: boolean; delegateMode?: boolean };
}): ConversationPresetGate | undefined {
	const host = presetToolHostOf(input.session);
	if (!host) return undefined;
	const activeTools = applyAgentPresetGate({
		activeTools: host.activeTools,
		preset: input.preset,
		settings: input.settings,
		...input.modes,
	});
	return { activeTools, reloadPrompt: () => host.reloadPrompt() };
}

export function createPresetHandlers(runtime: PresetHandlerRuntime): PresetHandlers {
	const presets = (what: string): PresetState => {
		const state = runtime.options.presets;
		if (!state) throw new CoreEngineNotReadyError(what);
		return state;
	};
	const sessions = (what: string): PresetSessionLookup => {
		const lookup = runtime.options.sessions;
		if (!lookup) throw new CoreEngineNotReadyError(what);
		return lookup;
	};
	const transcript = (what: string): PresetTranscriptPort => {
		const port = runtime.options.presetTranscript?.();
		if (!port) throw new CoreEngineNotReadyError(what);
		return port;
	};
	const settings = (): ClientSettings | undefined =>
		runtime.options.stateStore?.()?.getSettingsSnapshot(runtime.clientId);
	const lang = (): string => runtime.options.getLang?.() ?? "zh";
	const announce = (receipt: PresetReceipt): void => {
		if (runtime.options.transport.isClosed()) return;
		runtime.options.transport.send({
			type: "notice",
			level: receipt.level,
			text: receipt.text,
			textEn: receipt.textEn,
		});
	};
	const flushSnapshot = (): void => runtime.publisher.request();

	const agentPresetNames = (id: string): { name: string; nameEn: string } => {
		const hit = PI_AGENT_PRESETS.find((p) => p.id === id);
		return { name: localizedName(hit, lang(), id), nameEn: localizedName(hit, "en", id) };
	};

	const selectAgentPreset = async (
		deps: { state: PresetState; lookup: PresetSessionLookup },
		preset: string,
	): Promise<void> => {
		const { state, lookup } = deps;
		const conv = runtime.registry.activeConv();
		if (!conv) {
			announce(agentPresetRefusedReceipt("no-conversation", ""));
			return;
		}
		const currentSettings = settings();
		const current = agentPresetOf({ preset: state.agentPresetOf(conv.id), settings: currentSettings });
		const session = lookup.get(conv.id)?.session;
		const blank = isBlankConversation({
			queued: conv.queues.total(),
			messages: session?.messages,
			isStreaming: session?.isStreaming,
		});

		if (state.lockedOf(conv.id) || !blank) {
			state.setAgentPreset(conv.id, current, true);
			const locked = agentPresetNames(current);
			announce(agentPresetRefusedReceipt("locked", locked.name, locked.nameEn));
			flushSnapshot();
			return;
		}
		const hit = PI_AGENT_PRESETS.find((p) => p.id === preset);
		if (!hit) {
			announce(agentPresetRefusedReceipt("unknown", preset));
			return;
		}
		let opened: { session: TurnCapableSession };
		try {
			opened = await lookup.ensure(conv);
		} catch (error) {
			announce(agentPresetRefusedReceipt("no-tools", error instanceof Error ? error.message : String(error)));
			flushSnapshot();
			return;
		}
		const chatModes = runtime.options.chatModes;
		const gate = gateConversationPreset({
			session: opened.session,
			preset: hit.id,
			settings: currentSettings,
			modes: {
				planMode: chatModes?.planModeOf(conv.id) === true,
				delegateMode: chatModes?.delegateModeOf(conv.id) === true,
			},
		});
		if (!gate) {
			announce(agentPresetRefusedReceipt("no-tools", conv.id));
			flushSnapshot();
			return;
		}
		try {

			await gate.reloadPrompt();
		} catch {}
		state.setAgentPreset(conv.id, hit.id, false);
		const switched = agentPresetNames(hit.id);
		announce(agentPresetSwitchedReceipt(switched.name, switched.nameEn));
		flushSnapshot();
	};

	const setPermissionPreset = async (port: PresetTranscriptPort, state: PresetState, preset: string): Promise<void> => {
		const conv = runtime.registry.activeConv();
		if (!conv) {
			announce(permissionPresetRefusedReceipt("no-conversation", ""));
			return;
		}
		const hit = PI_PERMISSION_OPTIONS.find((p) => p.value === preset);
		if (!hit) {
			announce(permissionPresetRefusedReceipt("unknown", preset));
			return;
		}
		const unchanged = permissionPresetOf({ preset: state.permissionOf(conv.id), settings: settings() }) === hit.value;

		let persisted: PresetEntryResult;
		try {
			persisted = await port.setPermission(hit.value, conv.id);
		} catch {

			persisted = "failed";
		}
		if (persisted === "failed") {
			announce(permissionPresetEntryReceipt("failed"));
			flushSnapshot();
			return;
		}
		if (unchanged) {
			if (persisted === "transient") announce(permissionPresetEntryReceipt("transient"));
			flushSnapshot();
			return;
		}
		state.setPermission(conv.id, hit.value);
		announce(
			permissionPresetSwitchedReceipt(localizedName(hit, lang(), hit.value), localizedName(hit, "en", hit.value)),
		);
		if (persisted === "transient") announce(permissionPresetEntryReceipt("transient"));
		flushSnapshot();
	};

	return {

		selectAgentPreset: (preset: string) =>
			selectAgentPreset(
				{ state: presets("selectAgentPreset"), lookup: sessions("selectAgentPreset.sessions") },
				preset,
			),
		setPermissionPreset: (preset: string) =>
			setPermissionPreset(transcript("setPermissionPreset"), presets("setPermissionPreset"), preset),
	};
}

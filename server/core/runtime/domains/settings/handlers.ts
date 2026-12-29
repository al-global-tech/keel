import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type {
	PresetCatalogMessage,
	PresetExportMessage,
	PresetImportMessage,
	PresetImportUrlMessage,
	PresetShareMessage,
	SettingsFramePort,
	SettingsPatchInput,
} from "../../contracts/settings.js";
import type { TransportPort } from "../../contracts/ports.js";
import type { UiApprovalRule, UiSubagentTemplate } from "../../../../../shared/protocol.js";

export interface SettingsHandlersOptions {

	settings?: () => SettingsFramePort | undefined;
	transport: TransportPort;

	flushSnapshot?(): void;

	releasePendingApprovals?(reason: string): number;
}

export interface SettingsHandlers {
	setSettings(partial: SettingsPatchInput): Promise<void>;
	refreshSettings(): void;
	savePreset(name: string, groups?: readonly string[]): Promise<void>;
	applyPreset(name: string): Promise<void>;
	deletePreset(name: string): Promise<void>;
	exportPreset(msg: PresetExportMessage): Promise<void>;
	importPreset(msg: PresetImportMessage): Promise<void>;
	importPresetFromUrl(msg: PresetImportUrlMessage): Promise<void>;
	pushPresetCatalog(msg: PresetCatalogMessage): Promise<void>;
	sharePreset(msg: PresetShareMessage): Promise<void>;
	saveApprovalRule(rule: UiApprovalRule): Promise<void>;
	saveApprovalRules(rules: UiApprovalRule[]): Promise<void>;
	deleteApprovalRule(id: string): Promise<void>;
	resetBuiltinApprovalRule(id: string): Promise<void>;
	saveSubagentTemplate(template: UiSubagentTemplate): Promise<void>;
	deleteSubagentTemplate(name: string): Promise<void>;
	reloadExtensions(): Promise<void>;
	setLocale(locale: string): Promise<void>;
}

export function createSettingsHandlers(options: SettingsHandlersOptions): SettingsHandlers {
	const notice = (level: "info" | "warning" | "error", text: string, textEn: string): void => {
		if (options.transport.isClosed()) return;
		options.transport.send({ type: "notice", level, text, textEn });
	};
	const port = (what: string): SettingsFramePort => {
		const settings = options.settings?.();
		if (!settings) throw new CoreEngineNotReadyError(what);
		return settings;
	};
	let warnedMarkers = false;

	const applySettings = async (settings: SettingsFramePort, partial: SettingsPatchInput): Promise<void> => {
		const { disabledMarkers, ...rest } = partial;
		let markerChanged = false;
		if (disabledMarkers !== undefined) {
			if (settings.setDisabledMarkers) {
				settings.setDisabledMarkers(disabledMarkers);
				markerChanged = true;
			} else if (!warnedMarkers) {

				warnedMarkers = true;
				notice(
					"warning",
					"标记开关在当前引擎暂不支持，其余设置已保存",
					"Marker toggles are not supported by this engine yet; other settings were saved",
				);
			}
		}

		await settings.set(rest as Record<string, unknown>);
		if (rest.toolApprovalEnabled === false) {
			options.releasePendingApprovals?.("审批已全局关闭 / Tool approval was disabled globally");
		}
		if (markerChanged) {
			settings.push();
			options.flushSnapshot?.();
		}
	};

	return {

		setSettings(partial: SettingsPatchInput): Promise<void> {
			const settings = port("setSettings");
			return applySettings(settings, partial ?? {});
		},

		refreshSettings(): void {
			port("refreshSettings").refreshResources();
		},

		savePreset: (name, groups) => port("savePreset").savePreset(name, groups),
		applyPreset: (name) => port("applyPreset").applyPreset(name),
		deletePreset: (name) => port("deletePreset").deletePreset(name),
		exportPreset: (msg) => port("exportPreset").exportPreset(msg),
		importPreset: (msg) => port("importPreset").importPreset(msg),
		importPresetFromUrl: (msg) => port("importPresetFromUrl").importPresetFromUrl(msg),
		pushPresetCatalog: (msg) => port("pushPresetCatalog").pushPresetCatalog(msg),
		sharePreset: (msg) => port("sharePreset").sharePreset(msg),

		saveApprovalRule: (rule) => port("saveApprovalRule").saveApprovalRule(rule),
		saveApprovalRules: (rules) => port("saveApprovalRules").saveApprovalRules(rules),
		deleteApprovalRule: (id) => port("deleteApprovalRule").deleteApprovalRule(id),
		resetBuiltinApprovalRule: (id) => port("resetBuiltinApprovalRule").resetBuiltinApprovalRule(id),

		saveSubagentTemplate: (template) => port("saveSubagentTemplate").saveTemplate(template),
		deleteSubagentTemplate: (name) => port("deleteSubagentTemplate").deleteTemplate(name),

		async reloadExtensions(): Promise<void> {
			const settings = port("reloadExtensions");
			if (!settings.applyRuntime) throw new CoreEngineNotReadyError("reloadExtensions.applyRuntime");
			await settings.applyRuntime();
		},

		async setLocale(locale: string): Promise<void> {
			const settings = port("setLocale");
			if (!settings.setLocale) throw new CoreEngineNotReadyError("setLocale");
			await settings.setLocale(locale);
		},
	};
}

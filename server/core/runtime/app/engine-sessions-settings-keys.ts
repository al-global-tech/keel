import type { ClientSettings } from "../settings-schema.js";

export const gatingKeysChanged = (before: Partial<ClientSettings>, after: Partial<ClientSettings>): boolean =>
	(
		[
			"disabledAgentTools",
			"toolOnDemandTools",
			"disabledPluginTools",
			"disabledPlugins",
			"toolPromptOverrides",
			"toolLazyLoading",
			"terminalToolsEnabled",
			"questionnaireEnabled",
		] as const
	).some((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));

export const pluginKeysChanged = (before: Partial<ClientSettings>, after: Partial<ClientSettings>): boolean =>
	(["disabledPluginTools", "disabledPlugins"] as const).some(
		(key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
	);

export const compactionKeysChanged = (before: Partial<ClientSettings>, after: Partial<ClientSettings>): boolean =>
	before.softCapTokens !== after.softCapTokens ||
	JSON.stringify(before.softCapByModel) !== JSON.stringify(after.softCapByModel);

import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "../../settings-schema.js";
import type { ClientId } from "../../contracts/ids.js";
import type { StatePort } from "../../contracts/ports.js";
import { applySettingsPatch, writeSetting } from "./patch.js";
import { buildSettingsView } from "./read-model.js";
import type { SettingsPromptNormalizers, SettingsView } from "./read-model.js";

export function settingsStateKey(clientId: ClientId): string {
	return `settings:${clientId}`;
}

export interface SettingsLoadResult {

	settings: ClientSettings;
	view: SettingsView;
}

export interface SettingsSaveResult extends SettingsLoadResult {
	changed: string[];
	ignored: string[];
	version: number;
}

export class SettingsStore {
	private revision = 0;

	constructor(
		private readonly state: StatePort,
		private readonly prompt: SettingsPromptNormalizers,
	) {}

	version(): number {
		return this.revision;
	}

	load(clientId: ClientId): SettingsLoadResult {
		const settings = this.effective(clientId);
		return { settings, view: buildSettingsView({ current: settings, prompt: this.prompt }) };
	}

	save(clientId: ClientId, patch: Partial<ClientSettings> | null | undefined): SettingsSaveResult {
		const before = this.effective(clientId);
		const result = applySettingsPatch(before, patch);
		if (result.changed.length === 0) {
			return {
				settings: before,
				view: buildSettingsView({ current: before, prompt: this.prompt }),
				changed: result.changed,
				ignored: result.ignored,
				version: this.revision,
			};
		}
		this.persist(clientId, result.changed, result.next);
		this.revision += 1;
		const settings = this.effective(clientId);
		return {
			settings,
			view: buildSettingsView({ current: settings, prompt: this.prompt }),
			changed: result.changed,
			ignored: result.ignored,
			version: this.revision,
		};
	}

	private stored(clientId: ClientId): Partial<ClientSettings> {
		const raw = this.state.read(settingsStateKey(clientId));
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
		return applySettingsPatch({}, raw as Partial<ClientSettings>).next;
	}

	private effective(clientId: ClientId): ClientSettings {
		const settings = structuredClone(DEFAULT_CLIENT_SETTINGS);
		for (const [rawKey, value] of Object.entries(this.stored(clientId))) {
			if (value === undefined) continue;
			writeSetting(settings, rawKey as keyof ClientSettings, value);
		}
		return { ...settings, ...buildSettingsView({ current: settings, prompt: this.prompt }) };
	}

	private persist(clientId: ClientId, changed: readonly string[], next: Partial<ClientSettings>): void {
		const keys = new Set(changed);
		const stored: Record<string, unknown> = { ...this.stored(clientId) };
		for (const [key, value] of Object.entries(next)) {
			if (keys.has(key)) stored[key] = value;
		}
		this.state.write(settingsStateKey(clientId), stored);
	}
}

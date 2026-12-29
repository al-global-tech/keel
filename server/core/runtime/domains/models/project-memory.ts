import type { ClientId } from "../../contracts/ids.js";
import type { ModelAdminPort, ModelMemoryPort, ProjectKeyPins } from "../../contracts/model-admin.js";
import type { TurnCapableSession } from "../../contracts/session.js";

export const MODEL_MEMORY_ENGINE = "pi";

export interface ParsedModelId {
	provider: string;
	id: string;
}

export function parseModelId(modelId: string): ParsedModelId | undefined {
	const slash = modelId.indexOf("/");
	if (slash <= 0 || slash === modelId.length - 1) return undefined;
	return { provider: modelId.slice(0, slash), id: modelId.slice(slash + 1) };
}

export function modelKeyOf(value: unknown): ParsedModelId | undefined {
	if (!value || typeof value !== "object") return undefined;
	const cur = value as { provider?: unknown; id?: unknown };
	return typeof cur.provider === "string" && typeof cur.id === "string"
		? { provider: cur.provider, id: cur.id }
		: undefined;
}

export interface ProjectMemoryOptions {
	clientId: ClientId;
	memory: ModelMemoryPort;

	admin?: ModelAdminPort;
}

export interface ProjectModelRestore {
	cwd: string;
	session: TurnCapableSession;

	resolveModel?(provider: string, id: string): Promise<unknown | undefined>;

	onModelChanged?(): void;
}

export interface ProjectMemory {

	rememberActiveKey(cwd: string, provider: string, keyName: string): void;

	forgetKey(cwd: string, provider: string): void;

	rememberModel(cwd: string, modelId: string): void;

	restoreKeysForProject(cwd: string): Promise<void>;

	restoreKeyForModel(cwd: string, modelId: string): Promise<void>;

	restoreModelForProject(input: ProjectModelRestore): Promise<boolean>;

	repointDeletedKey(provider: string, deletedKeyName: string, newActive: string | null): void;

	rememberedModel(cwd: string): string | undefined;
}

export interface ProjectKeyPinsOptions {

	clientId(): ClientId;

	cwd(): string;

	memory(): ModelMemoryPort | undefined;
	admin?(): ModelAdminPort | undefined;
}

export function bindProjectKeyPins(options: ProjectKeyPinsOptions): ProjectKeyPins {
	const project = (): ProjectMemory | undefined => {
		const memory = options.memory();
		if (!memory) return undefined;
		const admin = options.admin?.();
		return createProjectMemory({ clientId: options.clientId(), memory, ...(admin ? { admin } : {}) });
	};
	return {
		remember: (provider, keyName) => project()?.rememberActiveKey(options.cwd(), provider, keyName),
		forget: (provider) => project()?.forgetKey(options.cwd(), provider),
		repointDeleted: (provider, deletedKeyName, newActive) =>
			project()?.repointDeletedKey(provider, deletedKeyName, newActive),
	};
}

function hasStarted(session: TurnCapableSession): boolean {
	return (session.messages?.length ?? 0) > 0;
}

export function createProjectMemory(options: ProjectMemoryOptions): ProjectMemory {
	const { clientId, memory, admin } = options;

	async function restoreKeyForModel(cwd: string, modelId: string): Promise<void> {
		const parsed = parseModelId(modelId);
		if (!admin || !parsed) return;
		const { provider } = parsed;
		const projectPin = memory.getProjectProviderKey(clientId, cwd, provider);
		if (projectPin) {
			if (admin.getActiveKeyName(provider) === projectPin) return;
			if (!admin.hasProviderKey(provider, projectPin)) {
				memory.deleteProjectProviderKey(clientId, cwd, provider);
				return;
			}
			const ok = await admin.activateProviderKey(provider, projectPin, { silent: true });
			if (!ok) memory.deleteProjectProviderKey(clientId, cwd, provider);
			return;
		}

		const globalPin = memory.getDefaultProviderKey(provider);
		if (!globalPin) return;
		if (admin.getActiveKeyName(provider) === globalPin) return;
		if (!admin.hasProviderKey(provider, globalPin)) return;
		await admin.activateProviderKey(provider, globalPin, { silent: true });
	}

	return {
		rememberActiveKey(cwd, provider, keyName): void {
			memory.saveProjectProviderKey(clientId, cwd, provider, keyName);
		},

		forgetKey(cwd, provider): void {
			memory.deleteProjectProviderKey(clientId, cwd, provider);
		},

		rememberModel(cwd, modelId): void {
			memory.saveProjectModel(clientId, cwd, modelId, MODEL_MEMORY_ENGINE);
			const parsed = parseModelId(modelId);
			if (!parsed) return;
			const active = admin?.getActiveKeyName(parsed.provider);
			if (active) memory.saveProjectProviderKey(clientId, cwd, parsed.provider, active);
		},

		async restoreKeysForProject(cwd): Promise<void> {

			const saved = memory.getProjectProviderKeys?.(clientId, cwd);
			if (!saved || !admin) return;
			for (const [provider, keyName] of Object.entries(saved)) {
				if (admin.getActiveKeyName(provider) === keyName) continue;
				if (!admin.hasProviderKey(provider, keyName)) {
					memory.deleteProjectProviderKey(clientId, cwd, provider);
					continue;
				}
				const ok = await admin.activateProviderKey(provider, keyName, { silent: true });
				if (!ok) memory.deleteProjectProviderKey(clientId, cwd, provider);
			}
		},

		restoreKeyForModel,

		async restoreModelForProject(input): Promise<boolean> {
			const saved = this.rememberedModel(input.cwd);
			if (!saved) return false;

			if (hasStarted(input.session)) return false;
			const parsed = parseModelId(saved);
			if (!parsed) return false;
			const model = await input.resolveModel?.(parsed.provider, parsed.id);
			if (!model) return false;
			await restoreKeyForModel(input.cwd, saved);
			const current = modelKeyOf(input.session.model);
			if (current && current.provider === parsed.provider && current.id === parsed.id) return false;
			if (!input.session.setModel) return false;
			await input.session.setModel(model);
			input.onModelChanged?.();
			return true;
		},

		repointDeletedKey(provider, deletedKeyName, newActive): void {
			memory.repointDeletedKeyEverywhere?.(provider, deletedKeyName, newActive);
			memory.repointDeletedKeyInDefault?.(provider, deletedKeyName, newActive);
		},

		rememberedModel(cwd): string | undefined {
			return memory.getProjectModel(clientId, cwd, MODEL_MEMORY_ENGINE) ?? memory.getDefaultModel(MODEL_MEMORY_ENGINE);
		},
	};
}

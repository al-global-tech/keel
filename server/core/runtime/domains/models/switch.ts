import type { ClientId } from "../../contracts/ids.js";
import type { ModelAdminPort, ModelMemoryPort } from "../../contracts/model-admin.js";
import type { TransportPort } from "../../contracts/ports.js";
import type { TurnCapableSession } from "../../contracts/session.js";
import { isThinkingLevel } from "../../../../../shared/thinking-levels.js";
import { createProjectMemory, MODEL_MEMORY_ENGINE, modelKeyOf, parseModelId } from "./project-memory.js";

export interface ModelSwitcherOptions {
	clientId: ClientId;

	cwd(conversationId?: string): string;
	transport: TransportPort;
	modelAdmin?: ModelAdminPort;
	modelMemory?: ModelMemoryPort;

	resolveModel?(provider: string, id: string): Promise<unknown | undefined>;

	sessionOf(conversationId?: string): TurnCapableSession | undefined;
	flushSnapshot(): void;

	pushDefaultModel(): void;

	onSessionModelChanged?(conversationId?: string): void;
}

const missingModelMessage = (modelId: string): string =>
	`模型不存在或供应商未注册：${modelId}（扩展注册的 provider 需对应扩展已加载）`;

export interface SetModelOptions {

	remember?: boolean;

	conversationId?: string;
}

export interface ModelSwitchers {
	setModel(modelId: string, options?: SetModelOptions): Promise<void>;
	setDefaultModel(modelId: string): Promise<void>;
	clearDefaultModel(): void;
	setThinking(level: string, conversationId?: string): void;
}

export function createModelSwitchers(options: ModelSwitcherOptions): ModelSwitchers {
	const notice = (level: "info" | "warning" | "error", text: string, textEn: string): void => {
		if (!options.transport.isClosed()) options.transport.send({ type: "notice", level, text, textEn });
	};
	const settingsOf = (conversationId?: string) => options.sessionOf(conversationId)?.settingsManager;
	const project = (): ReturnType<typeof createProjectMemory> | undefined =>
		options.modelMemory
			? createProjectMemory({
					clientId: options.clientId,
					memory: options.modelMemory,
					...(options.modelAdmin ? { admin: options.modelAdmin } : {}),
				})
			: undefined;

	return {
		async setModel(modelId: string, opts?: SetModelOptions): Promise<void> {
			const conversationId = opts?.conversationId;
			try {
				const session = options.sessionOf(conversationId);
				if (!session) throw new Error("没有可切换模型的会话");
				const parsed = parseModelId(modelId);
				if (!parsed) throw new Error(`无效的模型 ID：${modelId}`);
				const model = await options.resolveModel?.(parsed.provider, parsed.id);
				if (!model) throw new Error(missingModelMessage(modelId));
				await project()?.restoreKeyForModel(options.cwd(conversationId), modelId);
				if (!session.setModel) throw new Error("当前会话不支持切换模型");
				await session.setModel(model);
				options.onSessionModelChanged?.(conversationId);
				if (opts?.remember !== false) project()?.rememberModel(options.cwd(conversationId), modelId);
			} catch (err) {
				notice("error", `切换模型失败：${(err as Error).message}`, `Failed to switch model: ${(err as Error).message}`);
			}
			options.flushSnapshot();
		},

		async setDefaultModel(modelId: string): Promise<void> {
			try {
				const memory = options.modelMemory;
				if (!memory) throw new Error("模型记忆未接");
				const parsed = parseModelId(modelId);
				if (!parsed) throw new Error(`无效的模型 ID：${modelId}`);
				if (!(await options.resolveModel?.(parsed.provider, parsed.id))) throw new Error(missingModelMessage(modelId));
				memory.saveDefaultModel(modelId, MODEL_MEMORY_ENGINE);
				const active = options.modelAdmin?.getActiveKeyName(parsed.provider);
				if (active) memory.saveDefaultProviderKey(parsed.provider, active);
				try {
					settingsOf()?.setDefaultModelAndProvider?.(parsed.provider, parsed.id);
				} catch {}
				options.pushDefaultModel();
				notice(
					"info",
					`🌍 已设全局默认模型 ${modelId}（新项目自动使用，项目记忆优先）`,
					`🌍 Global default model set to ${modelId} (new projects follow it; project memory wins)`,
				);
			} catch (err) {
				notice(
					"error",
					`设置全局默认模型失败：${(err as Error).message}`,
					`Failed to set global default model: ${(err as Error).message}`,
				);
			}
			options.flushSnapshot();
		},

		clearDefaultModel(): void {
			options.modelMemory?.saveDefaultModel("", MODEL_MEMORY_ENGINE);
			try {
				settingsOf()?.setDefaultModelAndProvider?.(undefined, undefined);
			} catch {}
			options.pushDefaultModel();
			notice(
				"info",
				"🌍 已清除全局默认模型（新项目回到 SDK 默认）",
				"🌍 Global default model cleared (new projects use the SDK default)",
			);
			options.flushSnapshot();
		},

		setThinking(level: string, conversationId?: string): void {
			try {
				const session = options.sessionOf(conversationId);
				if (!session?.setThinkingLevel) throw new Error("当前会话不支持切换思考强度");

				const persist = isThinkingLevel(level);
				session.setThinkingLevel(level, { persist });
				const cur = modelKeyOf(session.model);
				if (persist && cur) settingsOf(conversationId)?.setModelThinkingLevel?.(cur.provider, cur.id, level);
			} catch (err) {
				notice(
					"error",
					`切换思考强度失败：${(err as Error).message}`,
					`Failed to switch thinking level: ${(err as Error).message}`,
				);
			}
			options.flushSnapshot();
		},
	};
}

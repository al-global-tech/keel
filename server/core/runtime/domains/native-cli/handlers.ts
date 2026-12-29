import type { NativeCliPort, NativeCliTarget } from "../../contracts/native-cli.js";
import { CoreEngineNotReadyError } from "../../contracts/core-engine-errors.js";
import type { Conversation, ConversationInit, ConversationRegistry } from "../../kernel/conversation/index.js";
import { newConversationId } from "../../kernel/conversation/new-id.js";
import type { NativeCliConfig, NativeCliConversation, ServerMessage } from "../../../../../shared/protocol.js";
import { validateNativeCliConfig } from "../../native-cli-meta.js";
import { defaultNativeCliTitle, deriveNativeCliTitleFromInput, isDefaultNativeCliTitle } from "./title.js";
import { NativeCliConversations, type NativeCliBinding } from "./state.js";

export interface NativeCliHandlersOptions {

	nativeCli?: () => NativeCliPort | undefined;
	registry: ConversationRegistry<Conversation>;

	state?: NativeCliConversations;

	createConversation(init: Partial<ConversationInit>): Conversation;

	cwd(): string;
	activeConversationId(): string | undefined;

	pushConversations(): void;

	noteSessionFile?(file: string, cwd?: string): void;

	refreshSessions?(): void;

	flushSnapshot(): void;
	emit(msg: ServerMessage): void;
	isClosed(): boolean;
}

export interface NativeCliHandlers {
	newCliChat(
		config: NativeCliConfig,
		cwd?: string,
		onReady?: (id: string) => void,
		initialTitle?: string,
	): Promise<boolean>;
	updateNativeCliTitleFromInput(conversationId: string, text: string): void;
	controlNativeCli(conversationId: string, terminalId: string, action: "detach" | "reconnect" | "stop"): Promise<void>;
	getNativeCliConversation(conversationId?: string): NativeCliConversation | undefined;
}

export function nativeCliTargetOf(input: {
	conversationId: string;
	binding: NativeCliBinding;
	conv: Conversation | undefined;
	fallbackCwd: string;
}): NativeCliTarget {
	return {
		conversationId: input.conversationId,
		terminalId: input.binding.terminalId,
		config: input.binding.config,
		cwd: input.conv?.meta.cwd ?? input.fallbackCwd,
		title: input.conv?.meta.title ?? "",
	};
}

export function nativeCliConversationOf(input: {
	port: NativeCliPort;
	conversationId: string;
	binding: NativeCliBinding;
	conv: Conversation | undefined;
	fallbackCwd: string;
}): NativeCliConversation {
	const status = input.port.statusOf(
		nativeCliTargetOf({
			conversationId: input.conversationId,
			binding: input.binding,
			conv: input.conv,
			fallbackCwd: input.fallbackCwd,
		}),
	);
	return {
		config: input.binding.config,
		terminalId: input.binding.terminalId,
		...(status ? { status } : {}),
	};
}

export function createNativeCliHandlers(options: NativeCliHandlersOptions): NativeCliHandlers {
	const state = options.state ?? new NativeCliConversations();

	const port = (what: string): NativeCliPort => {
		const target = options.nativeCli?.();
		if (!target) throw new CoreEngineNotReadyError(what);
		return target;
	};

	const targetOf = (conversationId: string, binding: NativeCliBinding): NativeCliTarget =>
		nativeCliTargetOf({
			conversationId,
			binding,
			conv: options.registry.get(conversationId),
			fallbackCwd: options.cwd(),
		});

	const run = async (work: () => void | Promise<void>): Promise<void> => {
		await work();
		options.flushSnapshot();
	};

	const launch = async (
		target: NativeCliPort,
		config: NativeCliConfig,
		cwd: string | undefined,
		onReady: ((id: string) => void) | undefined,
		initialTitle: string | undefined,
	): Promise<boolean> => {
		try {
			const checked = validateNativeCliConfig(config);

			const conversationId = newConversationId();
			const title = initialTitle?.trim() || defaultNativeCliTitle(checked);
			const started = await target.launch({
				conversationId,
				config: checked,
				cwd: cwd ?? options.cwd(),
				title,
			});
			const conv = options.createConversation({
				id: conversationId,
				cwd: started.cwd,
				title,
				kind: "cli",

				...(started.sessionFile ? { sessionFile: started.sessionFile } : {}),
			});
			if (started.sessionFile) options.noteSessionFile?.(started.sessionFile, started.cwd);
			state.bind(conv.id, checked, started.terminalId);
			options.pushConversations();
			options.flushSnapshot();

			options.refreshSessions?.();
			onReady?.(conv.id);
			return true;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (!options.isClosed())
				options.emit({
					type: "notice",
					level: "error",
					text: `新建 CLI 对话失败：${message}`,
					textEn: `Failed to create CLI conversation: ${message}`,
				});
			return false;
		}
	};

	return {

		newCliChat(config, cwd, onReady, initialTitle) {
			const target = port("newCliChat");
			return launch(target, config, cwd, onReady, initialTitle);
		},

		updateNativeCliTitleFromInput(conversationId: string, text: string): void {
			const target = port("updateNativeCliTitleFromInput");
			const binding = state.get(conversationId);
			if (!binding) return;
			const conv = options.registry.get(conversationId);
			if (!conv) return;
			const { preset, executable } = binding.config;

			if (!isDefaultNativeCliTitle(conv.meta.title, preset, executable)) return;
			const title = deriveNativeCliTitleFromInput(text, preset, executable);
			if (!title) return;
			conv.rename(title);
			target.applyTitle({ ...targetOf(conversationId, binding), title });
			options.pushConversations();
			options.flushSnapshot();
		},

		controlNativeCli(conversationId: string, terminalId: string, action: "detach" | "reconnect" | "stop") {
			const target = port("controlNativeCli");
			const binding = state.get(conversationId);

			if (!binding || binding.terminalId !== terminalId)
				return Promise.reject(new Error("CLI terminal does not belong to this conversation"));
			const request = targetOf(conversationId, binding);
			if (action === "detach") return run(() => target.detach(request));
			if (action === "reconnect") return run(() => target.reconnect(request));
			return run(() => target.stop(request));
		},

		getNativeCliConversation(conversationId?: string): NativeCliConversation | undefined {
			const target = port("getNativeCliConversation");
			const id = conversationId ?? options.activeConversationId();
			if (!id) return undefined;
			const binding = state.get(id);

			if (!binding) return undefined;
			return nativeCliConversationOf({
				port: target,
				conversationId: id,
				binding,
				conv: options.registry.get(id),
				fallbackCwd: options.cwd(),
			});
		},
	};
}

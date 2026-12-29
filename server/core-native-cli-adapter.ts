import type {
	NativeCliLaunch,
	NativeCliLaunched,
	NativeCliPort,
	NativeCliRestore,
	NativeCliRestored,
	NativeCliTarget,
} from "./core/runtime/contracts/native-cli.js";
import type { ServerMessage } from "../shared/protocol.js";
import { detachNativeCliTerminal, stopNativeCliTerminal } from "./native-cli-binding.js";
import { NativeCliHost, type NativeCliHostTerminals } from "./native-cli-host.js";
import type { NativeCliConfig } from "../shared/protocol.js";
import { terminatePersistentRemoteNativeCli } from "./remote-cli-persistence.js";
import type { RemoteSshService } from "./remote-ssh-service.js";

export type CoreNativeCliTerminals = NativeCliHostTerminals;

export function asCoreNativeCliTerminals(manager: unknown): CoreNativeCliTerminals | undefined {
	const candidate = manager as Partial<CoreNativeCliTerminals> | undefined;
	return candidate &&
		typeof candidate.detachNativeCli === "function" &&
		typeof candidate.stopNativeCli === "function" &&
		typeof candidate.hasPersistentNativeCli === "function"
		? (candidate as CoreNativeCliTerminals)
		: undefined;
}

export interface CoreNativeCliSinks {

	dataDir: string;

	terminalOf(conversationId: string, cwd?: string): CoreNativeCliTerminals | undefined;

	emit?(msg: ServerMessage): void;

	publish?(): void;

	refreshSessions?(): void;

	renameConversation?(conversationId: string, title: string): void;

	inheritModel?(preset: NativeCliConfig["preset"]): NativeCliConfig["model"] | undefined;

	notify?(input: {
		kind: "approval" | "done" | "error" | "question";
		eventId: string;
		sessionId: string;
		conversationId: string;
		occurredAt: number;
	}): void;

	remoteService?(): RemoteSshService | null;
}

const notWired = (member: string, needs: string): never => {
	throw new Error(`native CLI ${member} is not wired into this engine yet: it needs ${needs}`);
};

void notWired;

export function createCoreNativeCli(sinks: CoreNativeCliSinks): NativeCliPort {
	const remoteStop = (target: NativeCliTarget) => async () => {
		const service = sinks.remoteService?.() ?? null;
		const key = host.bindingKeyOf(target.conversationId);
		if (!service || !key) throw new Error("SSH service is unavailable; remote stop could not be confirmed");
		await terminatePersistentRemoteNativeCli(service, target.cwd, key);
	};

	const host = new NativeCliHost({
		dataDir: sinks.dataDir,
		terminalsOf: (conversationId, cwd) => sinks.terminalOf(conversationId, cwd),

		emit: (msg) => sinks.emit?.(msg),
		publish: () => sinks.publish?.(),
		refreshSessions: () => sinks.refreshSessions?.(),
		...(sinks.renameConversation ? { renameConversation: sinks.renameConversation } : {}),
		remoteService: () => sinks.remoteService?.() ?? null,
		...(sinks.inheritModel ? { inheritModel: sinks.inheritModel } : {}),
		...(sinks.notify ? { notify: sinks.notify } : {}),
	});

	return {
		launch: (input: NativeCliLaunch): Promise<NativeCliLaunched> => host.launch(input),
		restore: (input: NativeCliRestore): Promise<NativeCliRestored | undefined> => host.restore(input),
		statusOf: (target: NativeCliTarget) => host.statusOf(target.conversationId),
		reconnect: (target: NativeCliTarget): Promise<void> => host.reconnect(target),
		applyTitle: (target: NativeCliTarget): void => host.applyTitle(target),

		async stop(target: NativeCliTarget): Promise<void> {
			await stopNativeCliTerminal(sinks.terminalOf(target.conversationId), {
				terminalId: target.terminalId,
				keepAlive: Boolean(target.config.keepAlive),
				confirmRemote: remoteStop(target),
			});
		},

		detach(target: NativeCliTarget): void {
			detachNativeCliTerminal(sinks.terminalOf(target.conversationId), target.terminalId);
		},
	};
}

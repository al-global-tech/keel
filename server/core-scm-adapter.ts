import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { CoreScmCommitMessageSinks } from "./core/runtime/app/core-engine.js";
import type { ScmCommitMessagePort } from "./core/runtime/contracts/scm.js";
import type { ClientStateStore } from "./client-state.js";
import { generateScmCommitMessageForCurrent } from "./scm-commitmsg.js";

export interface CoreScmCommitMessageOptions {

	agentDir: string;

	stateStore: ClientStateStore;
}

export function createCoreScmCommitMessage(
	options: CoreScmCommitMessageOptions & CoreScmCommitMessageSinks,
): ScmCommitMessagePort {
	let runtime: Promise<ModelRuntime> | undefined;
	const runtimeOf = (): Promise<ModelRuntime> => {
		runtime ??= ModelRuntime.create({
			authPath: join(options.agentDir, "auth.json"),
			modelsPath: join(options.agentDir, "models.json"),
		}).catch((error: unknown) => {
			runtime = undefined;
			throw error;
		});
		return runtime;
	};

	return {
		async generateCommitMessage(input) {

			const settings = options.stateStore.getSettingsSnapshot(options.clientId);
			return generateScmCommitMessageForCurrent({
				cwd: input.cwd,
				model: options.sessionModel(),

				runtime: runtimeOf,
				lang: options.getLang(),
				promptMode: settings.scmCommitMsgPromptMode === "replace" ? "replace" : "append",
				customPrompt: settings.scmCommitMsgPrompt ?? "",
			});
		},
	};
}

import {
	createApprovalPlugin,
	createAskUserPlugin,
	createCodemodePlugin,
	createDefaultKeelPlugins,
	createSubagentPlugin,
	createToolSearchPlugin,
	type ApprovalPluginOptions,
	type AskUserPluginOptions,
	type HostToolSource,
	type ModeGate,
	type PathGuard,
	type PluginDef,
	type ProfilePatch,
	type ShellResolver,
	type SubagentPluginOptions,
} from "../../keel-engine/src/index.js";
import { resolveToolShell } from "../bg-tasks/shell.js";

export interface KeelProfileHooks {

	readonly onPromoteTools: (sessionId: string, names: readonly string[]) => void;

	readonly subagent: SubagentPluginOptions;

	readonly decideApproval: ApprovalPluginOptions["decide"];

	readonly predecideApproval?: ApprovalPluginOptions["predecide"];

	readonly askUser: AskUserPluginOptions["ask"];
}

export interface KeelProfileInput {
	readonly cwd: string;
	readonly agentDir?: string;

	readonly pathGuard: PathGuard;

	readonly shell?: ShellResolver;

	readonly hostTransport: boolean;
	readonly planGate: ModeGate | null;
	readonly delegateGate: ModeGate | null;
	readonly hostToolSource: HostToolSource;

	readonly remoteBackend?: PluginDef;

	readonly sandboxBackend?: PluginDef;
	readonly hooks: KeelProfileHooks;
}

export function buildKeelProfile(input: KeelProfileInput): {
	base: readonly PluginDef[];
	patches: readonly ProfilePatch[];
} {
	const base = createDefaultKeelPlugins({
		cwd: input.cwd,
		pathGuard: input.pathGuard,

		shell: input.shell ?? resolveToolShell,
		transport: { agentDir: input.agentDir },
	});
	if (input.remoteBackend && input.sandboxBackend) {

		throw new Error("exec-backend replaced twice: remoteBackend and sandboxBackend are mutually exclusive");
	}
	const backendOverride = input.remoteBackend ?? input.sandboxBackend;
	const patches: ProfilePatch[] = [
		{
			source: "keel-driver",
			...(backendOverride ? { replace: { "exec-backend": backendOverride } } : {}),
			...(input.hostTransport ? { disable: ["transport-pi-ai"] } : {}),
			insert: [
				createToolSearchPlugin({
					onPromote: (sessionId, names) => input.hooks.onPromoteTools(sessionId, names),
				}),
				createCodemodePlugin(),
				input.hostToolSource.plugin,

				...(input.planGate ? [input.planGate.plugin] : []),
				...(input.delegateGate ? [input.delegateGate.plugin] : []),
				createSubagentPlugin(input.hooks.subagent),
				createApprovalPlugin({
					decide: (call) => input.hooks.decideApproval(call),
					...(input.hooks.predecideApproval ? { predecide: input.hooks.predecideApproval } : {}),
				}),
				createAskUserPlugin({ ask: input.hooks.askUser }),
			],
		},
	];
	return { base, patches };
}

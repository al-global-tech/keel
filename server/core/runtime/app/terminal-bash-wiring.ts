import type { ServerLang } from "../i18n.js";
import type { NoteStructured } from "../contracts/session.js";
import type { TerminalBashTool } from "../contracts/terminal-bash.js";
import type { HostFaces } from "./host-faces.js";

export interface TerminalBashWiringDeps {
	getFaces(): HostFaces;
	clientId: string;
	langOf(clientId: string): string;
	getRuntime(): { noteConversation(conversationId: string, text: string, structured?: NoteStructured): Promise<void> };
}

const killSets = new WeakMap<object, Set<AbortController>>();

function killsFor(conv: object): Set<AbortController> {
	let set = killSets.get(conv);
	if (!set) {
		set = new Set<AbortController>();
		killSets.set(conv, set);
	}
	return set;
}

export function terminalBashOption(
	deps: TerminalBashWiringDeps,
	conv: { id: string },
	cwd: string,
): { terminalBash?: () => TerminalBashTool | undefined } {
	const faces = deps.getFaces();
	const factory = faces.terminalBash;
	if (!factory) return {};
	return {
		terminalBash: () =>
			factory({
				clientId: deps.clientId,
				conversationId: conv.id,
				cwd,
				manager: faces.terminalOf?.(conv.id, cwd),
				kills: killsFor(conv),
				lang: () => deps.langOf(deps.clientId) as ServerLang,
				deliverNote: (id, text, structured) => deps.getRuntime().noteConversation(id, text, structured),
			}),
	};
}

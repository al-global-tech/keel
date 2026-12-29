import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { TurnCapableSession } from "../../contracts/session.js";
import type { ActiveToolSet } from "../../../../../shared/tool-catalog.js";

export interface PresetToolHost {

	readonly activeTools: ActiveToolSet;

	reloadPrompt(): Promise<void>;
}

type PresetSessionSurface = Partial<
	Pick<AgentSession, "getAllTools" | "getActiveToolNames" | "setActiveToolsByName">
> & {
	resourceLoader?: { reload?: () => unknown };
};

export function presetToolHostOf(session: TurnCapableSession | undefined): PresetToolHost | undefined {
	const surface = session as unknown as PresetSessionSurface | undefined;
	if (!surface) return undefined;
	if (typeof surface.getAllTools !== "function") return undefined;
	if (typeof surface.getActiveToolNames !== "function") return undefined;
	if (typeof surface.setActiveToolsByName !== "function") return undefined;
	const reload = surface.resourceLoader?.reload;
	if (typeof reload !== "function") return undefined;
	return {
		activeTools: surface as unknown as ActiveToolSet,
		async reloadPrompt(): Promise<void> {

			await reload.call(surface.resourceLoader);
		},
	};
}

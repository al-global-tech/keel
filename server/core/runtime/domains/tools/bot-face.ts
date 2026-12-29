import type { BotToolFace } from "../../contracts/bots.js";
import type { ActiveToolSet } from "../../../../../shared/tool-catalog.js";

export type BotToolGateHost = Pick<ActiveToolSet, "getAllTools" | "setActiveToolsByName">;

export function botToolGateHostOf(session: unknown): BotToolGateHost | undefined {
	const surface = session as Partial<BotToolGateHost> | undefined;
	if (!surface) return undefined;
	if (typeof surface.getAllTools !== "function") return undefined;
	if (typeof surface.setActiveToolsByName !== "function") return undefined;
	return surface as BotToolGateHost;
}

export function applyBotToolGate(input: { host: BotToolGateHost; face: BotToolFace }): string[] {
	const names: string[] = [];
	for (const tool of input.host.getAllTools()) {
		let allowed = false;
		try {
			allowed = input.face.allows(tool.name);
		} catch {
			allowed = false;
		}
		if (allowed) names.push(tool.name);
	}
	input.host.setActiveToolsByName(names);
	return names;
}

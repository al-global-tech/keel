import { makeSubagentTool } from "../../subagents.js";
import type { SubagentToolHost } from "../../subagents.js";

export type SubagentTool = ReturnType<typeof makeSubagentTool>;

export function createSubagentTool(
	host: SubagentToolHost,
	selfConvId?: string | (() => string | undefined),
): SubagentTool {
	return makeSubagentTool(host, undefined, selfConvId);
}

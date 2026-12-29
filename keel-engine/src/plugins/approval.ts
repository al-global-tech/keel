import type { PluginDef } from "../kernel/types.js";
import { isReadOnlyTool, textResult, type ToolCallContext } from "../runtime/tool-registry.js";

export type ApprovalDecision =
	| "allow"
	| { readonly allow: true; readonly editedArgs?: Record<string, unknown> }
	| { readonly allow: false; readonly reason?: string };

export type ApprovalPreDecision = { readonly action: "allow" | "deny"; readonly reason?: string } | null;

export interface ApprovalPluginOptions {

	readonly predecide?: (call: ToolCallContext) => ApprovalPreDecision;

	shouldGate?: (call: ToolCallContext) => boolean;

	decide: (call: ToolCallContext) => Promise<ApprovalDecision> | ApprovalDecision;
}

export function createApprovalPlugin(options: ApprovalPluginOptions): PluginDef {
	const shouldGate = options.shouldGate ?? ((call) => !isReadOnlyTool(call.tool));
	return {
		id: "plugin-approval",
		description: "Tool execution approval middleware",
		requires: ["tools"],
		apply(ctx) {
			ctx.inject(["tools"], (subCtx) => {
				const tools = subCtx.get("tools");
				subCtx.effect(
					tools.use(async (call, next) => {
						const pre = options.predecide?.(call) ?? null;
						if (pre?.action === "allow") return next();
						if (pre?.action === "deny") {
							return textResult(`Tool "${call.tool.name}" denied: ${pre.reason ?? "Denied by approval rules"}`, true);
						}
						if (!shouldGate(call)) return next();
						const decision = await options.decide(call);
						if (decision === "allow") return next();
						if (decision.allow) {
							if (decision.editedArgs) call.args = decision.editedArgs;
							return next();
						}
						const reason = decision.reason?.trim() || "Denied by approval policy";
						return textResult(`Tool "${call.tool.name}" denied: ${reason}`, true);
					}),
				);
			});
		},
	};
}

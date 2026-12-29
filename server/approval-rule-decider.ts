import { evaluateApprovalRules, type ApprovalRule } from "./core/runtime/approval-rules.js";

export interface ApprovalRuleMatchInput {
	readonly toolName: string;
	readonly args: Record<string, unknown>;
	readonly capabilities?: readonly string[];
}

export type ApprovalRuleVerdict = { readonly action: "allow" | "deny"; readonly reason?: string } | null;

export interface ApprovalRuleDeciderOptions {
	readonly rules: () => readonly ApprovalRule[];
	readonly cwd: () => string;
	readonly workspaceRoots?: () => readonly string[];
}

export function createApprovalRuleDecider(options: ApprovalRuleDeciderOptions) {
	return (input: ApprovalRuleMatchInput): ApprovalRuleVerdict => {
		const rules = [...options.rules()];
		if (rules.length === 0) return null;
		const cwd = options.cwd();
		const roots = [...(options.workspaceRoots?.() ?? [])];
		const caps = input.capabilities;
		const evaluate = (table: ApprovalRule[]) =>
			evaluateApprovalRules(table, input.toolName, input.args, cwd, roots, caps);

		const denyOnly = evaluate(rules.filter((rule) => rule.action === "deny"));
		const verdict = denyOnly.action === "deny" ? denyOnly : evaluate(rules);
		if (verdict.action === "allow" || verdict.action === "deny") {
			const reason = verdict.reason ?? verdict.matchedRule?.reason ?? verdict.matchedRule?.label;
			return { action: verdict.action, ...(reason ? { reason } : {}) };
		}
		return null;
	};
}

import { evaluateApprovalRules, type ApprovalRule } from "../../approval-rules.js";

export interface AutoApproveRequest {
	rule: ApprovalRule;
	toolName: string;
	args: unknown;

	category?: string;
	cwd?: string;
	workspaceRoots?: readonly string[];
}

export function shouldAutoApprove(request: AutoApproveRequest): boolean {
	const evaluation = evaluateApprovalRules(
		[request.rule],
		request.toolName,
		request.args,
		request.cwd ?? "",
		request.workspaceRoots ? [...request.workspaceRoots] : [],
	);
	if (evaluation.action !== "allow") return false;
	if (request.category === undefined) return true;
	return evaluation.category?.id === request.category;
}

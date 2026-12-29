export type ApprovalRuleAction = "ask" | "deny" | "allow";

export type ApprovalRuleField = "command" | "path" | "params";

export type ApprovalRuleMatchKind = "regex" | "glob" | "contains" | "prefix" | "outside_workspace";

export interface ApprovalRule {
	id: string;
	enabled: boolean;
	tools: string[];
	field: ApprovalRuleField;
	match: ApprovalRuleMatchKind;
	value: string;
	action: ApprovalRuleAction;
	label: string;
	labelEn?: string;
	reason?: string;
	reasonEn?: string;
	categoryId?: string;
	builtin?: boolean;

	capabilities?: string[];
}

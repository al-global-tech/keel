import type { ApprovalRule } from "./approval-rules.js";
import { conversationToolAllowed } from "./conversation-tool-names.js";

export function ruleCapabilityApplies(rule: ApprovalRule, capabilities?: readonly string[]): boolean {
	if (!rule.capabilities || rule.capabilities.length === 0) return true;
	if (!capabilities || capabilities.length === 0) return false;
	const have = new Set(capabilities);
	return rule.capabilities.some((cap) => have.has(cap));
}

export function ruleToolMatches(rule: ApprovalRule, toolName: string): boolean {
	const targetTools = rule.tools.map((tool) => tool.trim().toLowerCase());
	if (targetTools.length === 0) return (rule.capabilities?.length ?? 0) > 0;
	return targetTools.includes("*") || conversationToolAllowed(new Set(targetTools), toolName.trim().toLowerCase());
}

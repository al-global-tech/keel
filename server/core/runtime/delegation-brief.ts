import { Type } from "typebox";
import { pick, type ServerLang } from "./i18n.js";

export const DELEGATION_SECTIONS = [
	"task",
	"expected_outcome",
	"required_tools",
	"must_do",
	"must_not_do",
	"context",
] as const;

export type DelegationSection = (typeof DELEGATION_SECTIONS)[number];

export interface DelegationBrief {
	task: string;
	expected_outcome: string;
	required_tools: string;
	must_do: string;
	must_not_do: string;
	context: string;
}

const MIN_LENGTH: Record<DelegationSection, number> = {
	task: 20,
	expected_outcome: 10,
	required_tools: 1,
	must_do: 1,
	must_not_do: 1,
	context: 1,
};

const SECTION_LABEL: Record<DelegationSection, string> = {
	task: "TASK",
	expected_outcome: "EXPECTED OUTCOME",
	required_tools: "REQUIRED TOOLS",
	must_do: "MUST DO",
	must_not_do: "MUST NOT DO",
	context: "CONTEXT",
};

function str(v: unknown): string {
	return typeof v === "string" ? v : "";
}

export function normalizeDelegationBrief(raw: unknown): DelegationBrief {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	return {
		task: str(r.task),
		expected_outcome: str(r.expected_outcome),
		required_tools: str(r.required_tools),
		must_do: str(r.must_do),
		must_not_do: str(r.must_not_do),
		context: str(r.context),
	};
}

export function validateDelegationBrief(brief: DelegationBrief, lang: ServerLang = "en"): string | null {
	for (const section of DELEGATION_SECTIONS) {
		const min = MIN_LENGTH[section];
		const got = brief[section].trim().length;
		if (got >= min) continue;
		const label = SECTION_LABEL[section];
		return pick(
			lang,
			`派单被驳回：${label} 段太短（至少 ${min} 字，当前 ${got} 字）。六段缺一不可、含糊不得：补全后重试。`,
			`Delegation rejected: section ${label} is too short (minimum ${min} chars, got ${got}). All six sections are mandatory and vague briefs fail: complete it and retry.`,
			"delegate.validate.short",
			{ section: label, min },
		);
	}
	return null;
}

export function buildDelegationPrompt(brief: DelegationBrief, templateName: string, lang: ServerLang = "en"): string {
	const firstLine = brief.task.split("\n")[0]?.trim().slice(0, 80) || templateName;
	const closer =
		lang === "zh"
			? "汇报要简洁：做了什么、证据（路径/行号/输出）、遇到的问题、下一步建议。不扩大范围。"
			: "Report back concisely: what was done, evidence (paths/line numbers/output), problems, suggested next steps. Do not expand scope.";
	return [
		`# ${templateName}: ${firstLine}`,
		``,
		`## TASK`,
		brief.task.trim(),
		``,
		`## EXPECTED OUTCOME`,
		brief.expected_outcome.trim(),
		``,
		`## REQUIRED TOOLS`,
		brief.required_tools.trim(),
		``,
		`## MUST DO`,
		brief.must_do.trim(),
		``,
		`## MUST NOT DO`,
		brief.must_not_do.trim(),
		``,
		`## CONTEXT`,
		brief.context.trim(),
		``,
		`---`,
		closer,
	].join("\n");
}

export const delegationBriefSchema = Type.Object(
	Object.fromEntries(DELEGATION_SECTIONS.map((section) => [section, Type.String()])) as Record<
		DelegationSection,
		ReturnType<typeof Type.String>
	>,
);

export function resolveBriefSpawn(input: {
	brief: unknown;
	templateName?: string;
	type?: string;
	lang: ServerLang;
}): { error: string } | { prompt: string; type: string } {
	if (!input.templateName) {
		return {
			error: pick(
				input.lang,
				'brief 必须同时指定 template（派给哪个专家模板）。用 conversation(action="templates") 看清单。',
				'brief requires template (which specialist to dispatch to). Use conversation(action="templates") to list them.',
				"subagents.spawn.brief.template",
			),
		};
	}
	const brief = normalizeDelegationBrief(input.brief);
	const problem = validateDelegationBrief(brief, input.lang);
	if (problem) return { error: problem };
	return { prompt: buildDelegationPrompt(brief, input.templateName, input.lang), type: input.type ?? "delegate" };
}

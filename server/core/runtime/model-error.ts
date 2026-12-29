import { pick, type ServerLang } from "./i18n.js";
import { isStallError } from "./subagent-stall.js";
import type { ModelErrorKind, ModelErrorReport, ModelRetrySummary } from "../../../shared/model-error-types.js";

export type { ModelErrorKind, ModelErrorReport, ModelRetrySummary };

export interface ModelErrorInfo {

	kind: ModelErrorKind;

	status?: number;

	summary: string;

	raw: string;
}

export const MODEL_ERROR_SUMMARY_CAP = 200;

export interface ModelRetryRecord extends ModelRetrySummary {
	errorMessage: string;
}

const QUOTA_PATTERN =
	/(?:insufficient[_\s-]?quota|quota[_\s-]?exceeded|exceeded (?:your|the) current quota|out of budget|billing|monthly usage limit|available balance|usage[_\s-]?limit|GoUsageLimitError|FreeUsageLimitError|"code"\s*:\s*"?1308(?![0-9]))/i;

const AUTH_PATTERN =
	/(?:invalid[_\s-]?api[_\s-]?key|incorrect api key|api[_\s-]?key[^.]{0,40}(?:invalid|missing|not (?:set|configured|valid))|unauthorized|unauthenticated|authentication|forbidden|permission denied|invalid (?:token|credentials)|token (?:is )?expired)/i;

const GATEWAY_STATUS = new Set([408, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527]);

const GATEWAY_PATTERN =
	/(?:bad gateway|gateway time-?out|request time-?out|upstream|cloudflare|nginx|proxy error|service (?:is )?temporarily unavailable|rate.?limit|too many requests)/i;

const HTML_PATTERN = /<!doctype|<html[\s>]|<body[\s>]|<head[\s>]|<\/(?:html|body|head)>/i;

const MODEL_PATTERN =
	/(?:model[_\s-]?not[_\s-]?found|no such model|model[_\s-]?not[_\s-]?supported|does not support (?:the )?model|context[_\s-]?length|maximum context|context window|invalid[_\s-]?request[_\s-]?error|content[_\s-]?policy|safety[_\s-]?system|unsupported (?:model|parameter))/i;

const STATUS_PATTERNS: readonly RegExp[] = [
	/^\s*(\d{3})(?!\d)/,
	/\bhttp(?:\/\s*[\d.]+)?\s*(?:status\s*(?:code)?\s*)?[:=]?\s*(\d{3})\b/i,
	/\bstatus(?:[_\s-]?code)?\s*[:=]\s*(\d{3})\b/i,
	/\b(?:error[_\s-]?)?code\s*[:=]\s*(\d{3})\b/i,
	/"(?:status|statusCode|code)"\s*:\s*(\d{3})\b/i,
];

const HTML_ENTITY_PATTERN = /&(?:nbsp|lt|gt|quot|apos|amp|#0*39|#x27);/gi;

const HTML_ENTITIES: Readonly<Record<string, string>> = {
	"&nbsp;": " ",
	"&lt;": "<",
	"&gt;": ">",
	"&quot;": '"',
	"&apos;": "'",
	"&#39;": "'",
	"&#x27;": "'",
	"&amp;": "&",
};

function collapseWhitespace(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

function clipSummary(text: string): string {
	if (text.length <= MODEL_ERROR_SUMMARY_CAP) return text;
	return `${text.slice(0, MODEL_ERROR_SUMMARY_CAP - 1).trimEnd()}…`;
}

export function extractModelErrorStatus(text: string): number | undefined {
	for (const pattern of STATUS_PATTERNS) {
		const hit = pattern.exec(text);
		if (!hit) continue;
		const value = Number(hit[1]);
		if (Number.isInteger(value) && value >= 100 && value <= 599) return value;
	}
	return undefined;
}

export function summarizeModelErrorText(text: string): string {
	const stripped = String(text ?? "")
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<[^>]*>/g, " ")
		.replace(HTML_ENTITY_PATTERN, (entity) => HTML_ENTITIES[entity.toLowerCase()] ?? " ");
	return clipSummary(collapseWhitespace(stripped));
}

function detectKind(text: string, status?: number): ModelErrorKind {
	if (isStallError(text)) return "stall";
	if (QUOTA_PATTERN.test(text)) return "quota";
	if (AUTH_PATTERN.test(text) || status === 401 || status === 403) return "auth";
	if (HTML_PATTERN.test(text) || GATEWAY_PATTERN.test(text)) return "gateway";
	if (status !== undefined && GATEWAY_STATUS.has(status)) return "gateway";
	if (MODEL_PATTERN.test(text)) return "model";

	if (status !== undefined && status >= 400 && status < 500 && status !== 409 && status !== 429) return "model";
	return "unknown";
}

function stripLeadingStatus(summary: string, status: number): string {
	const hit = new RegExp(`^${status}(?![0-9])\\s*[:.\\-–—]?\\s*`).exec(summary);
	return hit ? summary.slice(hit[0].length) : summary;
}

export function classifyModelError(text: string): ModelErrorInfo {
	const raw = typeof text === "string" ? text : String(text ?? "");
	const status = extractModelErrorStatus(raw);
	const cleaned = summarizeModelErrorText(raw);
	const info: ModelErrorInfo = {
		kind: detectKind(raw, status),
		summary: status === undefined ? cleaned : stripLeadingStatus(cleaned, status),
		raw,
	};
	if (status !== undefined) info.status = status;
	return info;
}

export function modelErrorReport(info: ModelErrorInfo): ModelErrorReport {
	const report: ModelErrorReport = { kind: info.kind, summary: info.summary };
	if (info.status !== undefined) report.status = info.status;
	return report;
}

export function modelErrorKindLabel(kind: ModelErrorKind, lang: ServerLang = "en"): string {
	switch (kind) {
		case "gateway":
			return pick(lang, "网关/代理错误", "Gateway/proxy error", "modelError.kind.gateway");
		case "auth":
			return pick(lang, "鉴权失败", "Authentication failed", "modelError.kind.auth");
		case "quota":
			return pick(lang, "配额不足", "Quota exhausted", "modelError.kind.quota");
		case "model":
			return pick(lang, "模型拒绝请求", "Model rejected the request", "modelError.kind.model");
		case "stall":
			return pick(lang, "子代理停滞", "Subagent stalled", "modelError.kind.stall");
		default:
			return pick(lang, "模型调用失败", "Model call failed", "modelError.kind.unknown");
	}
}

export function formatModelErrorBrief(info: ModelErrorInfo, lang: ServerLang = "en"): string {
	const parts = [modelErrorKindLabel(info.kind, lang)];
	if (info.status !== undefined) parts.push(`HTTP ${info.status}`);
	if (info.summary) parts.push(info.summary);
	return parts.join(" · ");
}

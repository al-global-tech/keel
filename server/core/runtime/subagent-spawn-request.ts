import { pick, type ServerLang } from "./i18n.js";
import { resolveBriefSpawn } from "./delegation-brief.js";
import { THINKING_LEVELS } from "./subagent-templates.js";

export const SUBAGENT_KEY_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,39}$/;

export interface SubagentSpawnRequest {
	key?: string;
	prompt?: string;

	brief?: unknown;
	type?: string;
	template?: string;
	model?: string;
	thinking?: string;
	isolation?: string;

	cwd?: string;

	sessionDir?: string;

	engine?: string;
	persist?: boolean;
	notifyOnDone?: boolean | "manual";
}

export interface NormalizedSpawnSpec {
	key?: string;
	prompt: string;
	type: string;
	templateName?: string;
	model?: string;
	thinking?: string;
	isolationMode?: "worktree" | "none";

	cwd?: string;
	sessionDir?: string;
	engine?: string;
	persist?: boolean;
	notifyOnDone?: boolean | "manual";
}

export interface SpawnRequestDeps {
	isTemplateUsable(name: string): boolean;
	getLang(): ServerLang;
}

export type SpawnRequestVerdict = { spec: NormalizedSpawnSpec } | { error: string };

export function createSpawnRequestNormalizer(
	deps: SpawnRequestDeps,
): (request: SubagentSpawnRequest, ordinal: number) => SpawnRequestVerdict {
	return (request, ordinal) => {
		const lang = deps.getLang();
		const rawKey = typeof request.key === "string" ? request.key.trim() : "";
		const label = rawKey ? `[${rawKey}]` : lang === "zh" ? `[第 ${ordinal} 项]` : `[task ${ordinal}]`;
		const hasBrief = request.brief !== undefined && request.brief !== null;
		let prompt = typeof request.prompt === "string" ? request.prompt : "";
		if (!prompt.trim() && !hasBrief) {
			return {
				error: pick(
					lang,
					`${label} 缺少 prompt。`,
					`${label} is missing a prompt.`,
					"subagents.spawn.task.missing.prompt",
					{ label },
				),
			};
		}
		if (rawKey && !SUBAGENT_KEY_PATTERN.test(rawKey)) {
			return {
				error: pick(
					lang,
					`${label} 的 key 不合法：只用字母/数字/下划线/点/横线，最长 40 字符。`,
					`${label} has an invalid key: use letters/digits/\`_.-\`, max 40 chars.`,
					"subagents.spawn.task.bad.key",
					{ label },
				),
			};
		}
		const rawType = typeof request.type === "string" && request.type.trim() ? request.type.trim() : undefined;
		const type = rawType ?? (hasBrief ? "delegate" : "general");
		const requestedTemplate =
			typeof request.template === "string" && request.template.trim() ? request.template.trim() : undefined;
		let templateName: string | undefined;
		if (requestedTemplate) {
			if (!deps.isTemplateUsable(requestedTemplate)) {
				return {
					error: pick(
						lang,
						`${label} 的子代理模板不可用：${requestedTemplate}（不存在或已停用）。用 conversation(action="templates") 看清单。`,
						`${label} requests an unavailable template: ${requestedTemplate} (missing or disabled). Use conversation(action="templates") to list them.`,
						"subagents.spawn.template.unavailable",
						{ label, "p.template": requestedTemplate },
					),
				};
			}
			templateName = requestedTemplate;
		} else if (!hasBrief && deps.isTemplateUsable(type)) {

			templateName = type;
		}
		if (hasBrief) {
			const resolved = resolveBriefSpawn({ brief: request.brief, templateName, type: rawType, lang });
			if ("error" in resolved) return { error: resolved.error };
			prompt = resolved.prompt;
		}
		const thinking =
			typeof request.thinking === "string" && request.thinking.trim() ? request.thinking.trim() : undefined;
		if (thinking && !THINKING_LEVELS.includes(thinking as (typeof THINKING_LEVELS)[number])) {
			return {
				error: pick(
					lang,
					`${label} 非法思考强度：${thinking}。可选档位：${THINKING_LEVELS.join(", ")}。`,
					`${label} has an invalid thinking level: ${thinking}. Allowed levels: ${THINKING_LEVELS.join(", ")}.`,
					"subagents.spawn.thinking.invalid",
					{ label, thinking, levels: THINKING_LEVELS.join(", ") },
				),
			};
		}
		const rawIsolation = typeof request.isolation === "string" ? request.isolation.trim().toLowerCase() : "";
		if (rawIsolation && rawIsolation !== "worktree" && rawIsolation !== "none") {
			return {
				error: pick(
					lang,
					`${label} 不支持的隔离模式：${rawIsolation}（可选 worktree / none）。`,
					`${label} uses an unsupported isolation mode: ${rawIsolation} (worktree / none).`,
					"subagents.spawn.isolation.invalid",
					{ label, isolation: rawIsolation },
				),
			};
		}
		const model = typeof request.model === "string" && request.model.trim() ? request.model.trim() : undefined;
		const engineRaw = typeof request.engine === "string" ? request.engine.trim() : "";

		const rawNotify: unknown = request.notifyOnDone;
		const notifyOnDone = typeof rawNotify === "boolean" ? rawNotify : rawNotify === "manual" ? "manual" : undefined;
		return {
			spec: {
				key: rawKey || undefined,
				prompt,
				type,
				templateName,
				model,
				thinking,
				isolationMode: rawIsolation === "worktree" || rawIsolation === "none" ? rawIsolation : undefined,
				engine: engineRaw || undefined,
				cwd: typeof request.cwd === "string" ? request.cwd : undefined,
				sessionDir:
					typeof request.sessionDir === "string" && request.sessionDir.trim() ? request.sessionDir.trim() : undefined,
				persist: request.persist,
				notifyOnDone,
			},
		};
	};
}

export function buildSpawnExtra(
	securityMode: "normal" | "read-only" | "no-write" | string,
	sessionDir?: string,
	engine?: string,
): { securityMode?: string; sessionDir?: string; engine?: string } | undefined {
	const extra: { securityMode?: string; sessionDir?: string; engine?: string } = {};
	if (securityMode !== "normal") extra.securityMode = securityMode;
	if (typeof sessionDir === "string" && sessionDir.trim()) extra.sessionDir = sessionDir.trim();
	if (typeof engine === "string" && engine.trim()) extra.engine = engine.trim();
	return Object.keys(extra).length > 0 ? extra : undefined;
}

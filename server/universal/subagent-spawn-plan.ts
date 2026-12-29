import { pick, type ServerLang } from "../i18n.js";
import type { SubagentSpawnSpec } from "../core/runtime/domains/subagents/host.js";
import type { SubagentToolHost } from "../core/runtime/subagents.js";
import { clampThinkingLevelToSupported } from "../../shared/thinking-levels.js";

export interface UniversalSubagentSpawnSpec extends SubagentSpawnSpec {

	title?: string;
}

export interface SubagentSpawnPlanInput {
	spec: UniversalSubagentSpawnSpec;
	lang: ServerLang;
	engine: string;

	template?: { thinkingLevel?: string };

	liveCount: number;
	maxLive: number;
}

export function subagentSpawnSpecOf(
	...args: Parameters<SubagentToolHost["spawnSubagent"]>
): UniversalSubagentSpawnSpec {
	const [prompt, type, cwd, templateName, model, parentId, persist, thinking, notifyOnDone, isolation, extra, signal] =
		args;
	return {
		prompt,
		type,
		cwd,
		templateName,
		model,
		parentId,
		persist,
		thinking,
		notifyOnDone,
		isolation,
		extra,
		signal,
	};
}

export type SubagentSpawnPlan = { ok: true; thinking?: string } | { ok: false; error: string };

export function planSubagentSpawn(input: SubagentSpawnPlanInput): SubagentSpawnPlan {
	const { spec, lang, engine } = input;

	if (spec.notifyOnDone === "manual") {
		return {
			ok: false,
			error: pick(
				lang,
				"notifyOnDone=manual 只有 keel 引擎支持；本引擎请用默认通知或 false。",
				"notifyOnDone=manual is only supported by the keel engine; use the default notification or false here.",
			),
		};
	}

	if (spec.isolation === "worktree") {
		return {
			ok: false,
			error: pick(
				lang,
				`${engine} 引擎不支持子代理工作树隔离（需要宿主自己建 Git 工作树并收尾，外部引擎没有这条路）：请去掉 isolation，或在 keel 引擎的会话里派发。`,
				`The ${engine} engine cannot isolate subagents in a Git worktree (that needs a host-side worktree and finalize step, which external engines do not expose): drop \`isolation\` or dispatch from a keel-engine conversation.`,
			),
		};
	}

	if (input.liveCount >= input.maxLive) {
		return {
			ok: false,
			error: pick(
				lang,
				`同时运行的子代理数量已达上限（${input.maxLive} 个），请先用 wait 等一部分完成、或用 stop 停掉不需要的再派发`,
				`Active subagent limit reached (${input.maxLive} live). Wait for some with wait_all or stop unneeded ones with stop before spawning more`,
			),
		};
	}

	const requested = spec.thinking?.trim() || input.template?.thinkingLevel?.trim() || undefined;
	return { ok: true, thinking: requested };
}

export function resolveSubagentThinking(
	desired: string | undefined,
	supported: readonly string[] | undefined,
): string | undefined {
	if (!desired) return undefined;
	if (!supported || supported.length === 0) return desired;
	return clampThinkingLevelToSupported(supported, desired);
}

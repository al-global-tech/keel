import { statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { pick, type ServerLang } from "./i18n.js";

export type LaunchCwdVerdict = { cwd: string } | { error: string };

export function applyLaunchCwd(
	spec: { cwd?: string },
	fallbackCwd: string | undefined,
	ctxCwd: string | undefined,
	lang: ServerLang,
	label: string,
): string | undefined {
	const verdict = resolveLaunchCwd({ requested: spec.cwd ?? fallbackCwd, ctxCwd, lang, label });
	if ("error" in verdict) return verdict.error;
	spec.cwd = verdict.cwd;
	return undefined;
}

export function resolveLaunchCwd(args: {
	requested: string | undefined;
	ctxCwd: string | undefined;
	lang: ServerLang;
	label: string;
}): LaunchCwdVerdict {
	const { requested, ctxCwd, lang, label } = args;

	const ctxBase = typeof ctxCwd === "string" && ctxCwd.trim() ? ctxCwd : undefined;
	const unavailable = (requestedDisplay: string): LaunchCwdVerdict => ({
		error: pick(
			lang,
			`${label} 的 cwd 不可用：请求 "${requestedDisplay}"（生效路径 "unavailable"：父对话未提供 cwd），已拒绝启动。请显式给出真实的 cwd，或在有父对话 cwd 的上下文中派单。`,
			`${label} requests an unusable cwd: requested "${requestedDisplay}" (effective path "unavailable": no parent cwd was provided); launch refused. Pass an explicit real cwd, or dispatch from a context that has a parent cwd.`,
			"subagents.spawn.cwd.unavailable",
			{ label, requested: requestedDisplay, effective: "unavailable" },
		),
	});
	if (requested === undefined) {

		return ctxBase !== undefined ? { cwd: ctxBase } : unavailable("<omitted>");
	}
	const trimmed = requested.trim();
	if (!trimmed) {
		return {
			error: pick(
				lang,
				`${label} 的 cwd 为空：省略 cwd 可使用父对话的目录，显式给出时必须是真实目录。`,
				`${label} has an empty cwd: omit cwd to use the parent conversation's directory; an explicit cwd must be a real directory.`,
				"subagents.spawn.cwd.empty",
				{ label },
			),
		};
	}

	if (!isAbsolute(trimmed) && ctxBase === undefined) return unavailable(requested);
	const effective = isAbsolute(trimmed) ? trimmed : resolve(ctxBase as string, trimmed);
	let isDirectory = false;
	try {
		isDirectory = statSync(effective).isDirectory();
	} catch {
		isDirectory = false;
	}
	if (!isDirectory) {
		return {
			error: pick(
				lang,
				`${label} 请求的 cwd 不可用：请求 "${requested}"（生效路径 "${effective}"）不是已存在的目录，已拒绝启动。用 conversation(action="templates") 之外的方式先确认目录存在，或省略 cwd 使用父对话目录。`,
				`${label} requests an unusable cwd: requested "${requested}" (effective path "${effective}") is not an existing directory; launch refused. Confirm the directory exists first, or omit cwd to use the parent conversation's directory.`,
				"subagents.spawn.cwd.unusable",
				{ label, requested, effective },
			),
		};
	}
	return { cwd: effective };
}

export interface SubagentSlashInvocation {

	type: string;
	prompt: string;

	model?: string;

	template?: string;

	persist: boolean;
}

export interface SubagentSlashParseError {
	error: string;
}

const USAGE_ZH =
	"用法: /subagent[:类型] [--model <provider/id>] [--template <模板名>] [--ephemeral] <提示词>" +
	"（子代理跑在**同一引擎**上，--model 只能是本引擎模型目录里的模型；默认持久化、留在历史里，--ephemeral 才是一次性）";
const USAGE_EN =
	"Usage: /subagent[:type] [--model <provider/id>] [--template <name>] [--ephemeral] <prompt> " +
	"(the subagent runs on the SAME engine; --model must be a model from this engine's catalog; persists by default, --ephemeral for a throwaway run)";

export function subagentSlashUsage(lang: "zh" | "en" = "zh"): string {
	return lang === "zh" ? USAGE_ZH : USAGE_EN;
}

export function parseSubagentSlash(
	name: string,
	args: string,
	lang: "zh" | "en" = "zh",
): SubagentSlashInvocation | SubagentSlashParseError {
	const type = name.startsWith("subagent:") ? name.slice("subagent:".length).trim() || "general" : "general";
	const tokens = args.split(/\s+/).filter(Boolean);
	let model: string | undefined;
	let template: string | undefined;
	let persist = true;

	let index = 0;
	for (; index < tokens.length; index++) {
		const token = tokens[index];
		const inline = token.match(/^--(model|template)=(.*)$/);
		if (inline) {
			const key = inline[1] as "model" | "template";
			const value = inline[2].trim();
			if (!value) return { error: subagentSlashUsage(lang) };
			if (key === "model") model = value;
			else template = value;
			continue;
		}
		if (token === "--model" || token === "--template") {
			const value = (tokens[index + 1] ?? "").trim();
			if (!value) return { error: subagentSlashUsage(lang) };
			if (token === "--model") model = value;
			else template = value;
			index += 1;
			continue;
		}
		if (token === "--persist") {

			persist = true;
			continue;
		}
		if (token === "--ephemeral" || token === "--no-persist") {
			persist = false;
			continue;
		}
		if (token.startsWith("--")) return { error: subagentSlashUsage(lang) };
		break;
	}

	const prompt = tokens.slice(index).join(" ").trim();
	if (!prompt) return { error: subagentSlashUsage(lang) };
	return { type, prompt, ...(model ? { model } : {}), ...(template ? { template } : {}), persist };
}

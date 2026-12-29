import { randomUUID } from "node:crypto";
import { readSkillInstruction } from "../skill-discovery.js";
import { parseSubagentSlash } from "./subagent-slash.js";
import type { PromptAttachment } from "../../shared/protocol.js";
import type { UniversalConversation } from "./universal-types.js";

export interface UniversalSlashHost {
	lang?: string;
	emitNotice(level: "info" | "warning" | "error", text: string, textEn?: string): void;
	spawnSubagent(
		prompt: string,
		type: string,
		cwd: string,
		templateName?: string,
		model?: string,
		parentId?: string,
		persist?: boolean,
	): Promise<{ convId: string }>;
	saveConversation(cwd: string, conv: UniversalConversation): Promise<void>;
	flushSnapshot(): void;
	collectSkills(cwd: string): Promise<Array<{ name: string; filePath: string }>>;
	reenterPrompt(
		text: string,
		attachments: PromptAttachment[] | undefined,
		queue: boolean | undefined,
		conv: UniversalConversation,
		rebuiltContext: string,
	): Promise<void>;
	handlesNativeSlash(name: string): boolean;
	execSlash(name: string, args: string): Promise<boolean>;
}

export interface SlashTurnInput {
	text: string;
	slash: { name: string; args: string };
	attachments?: PromptAttachment[];
	queue?: boolean;
	targetConv: UniversalConversation;
	targetCwd: string;
	rebuiltContext: string;
}

export async function runSlashTurn(host: UniversalSlashHost, input: SlashTurnInput): Promise<boolean> {
	const { slash, targetConv, targetCwd } = input;
	if (slash.name === "subagent" || slash.name.startsWith("subagent:")) {
		const lang = host.lang === "zh" ? "zh" : "en";
		const parsed = parseSubagentSlash(slash.name, slash.args, lang);
		if ("error" in parsed) {

			host.emitNotice("warning", parsed.error, parsed.error);
			return true;
		}
		try {
			const { convId } = await host.spawnSubagent(
				parsed.prompt,
				parsed.type,
				targetCwd,
				parsed.template,
				parsed.model,
				undefined,
				parsed.persist,
			);

			const dispatchNow = Date.now();
			const dispatchConv = targetConv;
			if (dispatchConv) {
				dispatchConv.messages.push({
					id: `u-${dispatchNow}-${randomUUID()}`,
					role: "user",
					content: [{ type: "text", text: input.text }],
					timestamp: dispatchNow,
				});
				dispatchConv.updatedAt = dispatchNow;
				if (!dispatchConv.isEphemeral) {
					await host.saveConversation(targetCwd, dispatchConv);
				}
				host.flushSnapshot();
			}
			host.emitNotice(
				"info",
				`已派发子代理（ID: ${convId.slice(0, 8)}），可在左侧对话列表查看其流式进展`,
				`Spawned subagent (${convId.slice(0, 8)}). Track its progress in the left conversation list`,
			);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err);
			host.emitNotice("error", `派发子代理失败: ${msg}`, `Failed to spawn subagent: ${msg}`);
		}
		return true;
	}
	if (slash.name.startsWith("skill:")) {
		const skillName = slash.name.slice(6);
		const skills = await host.collectSkills(targetCwd);
		const found = skills.find(
			(s) =>
				s.name.toLowerCase() === skillName.toLowerCase() ||
				`skill:${s.name}`.toLowerCase() === slash.name.toLowerCase(),
		);
		if (found) {
			const instruction = readSkillInstruction(found.filePath);
			const skillPrompt = instruction
				? `[Skill: ${found.name}]\n${instruction}\n\n[User Prompt]\n${slash.args || "执行此技能"}`
				: slash.args || input.text;
			await host.reenterPrompt(skillPrompt, input.attachments, input.queue, targetConv, input.rebuiltContext);
			return true;
		}
	}

	if (!host.handlesNativeSlash(slash.name)) {
		const handled = await host.execSlash(slash.name, slash.args);
		if (handled) return true;
	}
	return false;
}

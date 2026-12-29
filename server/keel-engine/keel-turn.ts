import type { AgentSession, CoreContentBlock, ModelRef } from "../../keel-engine/src/index.js";
import type { AgentEventSink, SteerOutcome } from "../universal/driver-base.js";
import type { PromptAttachment } from "../../shared/protocol.js";
import { bridgeSessionToSink } from "./keel-sink-bridge.js";

export function buildUserContent(
	prompt: string,
	attachments?: readonly PromptAttachment[],
): string | readonly CoreContentBlock[] {
	if (!attachments || attachments.length === 0) return prompt;

	const blocks: CoreContentBlock[] = [];
	const textParts: string[] = [];
	if (prompt.trim()) textParts.push(prompt);

	for (const att of attachments) {
		if (att.imageData && att.mimeType?.startsWith("image/")) {

			const cleanBase64 = att.imageData.replace(/^data:[^;]+;base64,/, "");
			blocks.push({ type: "image", data: cleanBase64, mimeType: att.mimeType });
			continue;
		}
		if (att.quote?.text) {
			textParts.push(`[Quoted ${att.quote.role} message]\n${att.quote.text}`);
			continue;
		}
		if (att.fileData) {
			textParts.push(`[Attachment: ${att.name ?? att.path}]\n${att.fileData}`);
			continue;
		}
		const ref = att.uploadPath || att.path;
		if (ref) {
			const range = att.lines ? ` (lines ${att.lines.start}-${att.lines.end})` : "";
			textParts.push(`[Referenced file: ${ref}${range}]`);
		}
	}

	const combinedText = textParts.join("\n\n");
	if (blocks.length === 0) return combinedText || prompt;

	return [{ type: "text", text: combinedText || "(image attachment)" }, ...blocks];
}

export interface KeelTurnInput {
	readonly session: AgentSession;
	readonly sink: AgentEventSink;

	readonly model: ModelRef;
	readonly prompt: string;
	readonly attachments?: readonly PromptAttachment[];

	readonly setActiveSink: (sink: AgentEventSink | null) => void;
}

export async function runKeelTurn(input: KeelTurnInput): Promise<void> {
	const { session, sink } = input;
	input.setActiveSink(sink);
	const detachSink = bridgeSessionToSink(session, sink);
	try {
		const result = await session.submit(buildUserContent(input.prompt, input.attachments));
		if (result.finalMessage?.stopReason === "error" && result.finalMessage.errorMessage) {
			sink.onError(result.finalMessage.errorMessage);
		} else if (result.maxStepsReached) {
			sink.onError(`Reached max tool steps limit (${result.steps}).`);
		}
		const usage = session.meter.finishTurn();
		sink.onTurnComplete({
			model: `${input.model.provider}/${input.model.id}`,
			...(usage ? { usage } : {}),
		});
	} catch (error) {
		sink.onError(error instanceof Error ? error : String(error));
	} finally {
		detachSink();
		input.setActiveSink(null);
	}
}

export async function steerKeelSession(
	session: AgentSession | null,
	prompt: string,
	attachments?: readonly PromptAttachment[],
): Promise<SteerOutcome> {
	if (!session || session.currentPhase !== "running") return "idle";
	await session.submit(buildUserContent(prompt, attachments), "steer");
	return "injected";
}

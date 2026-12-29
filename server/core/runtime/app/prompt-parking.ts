import type { TransportPort } from "../contracts/ports.js";
import type { TurnInput } from "../contracts/session.js";

const MAX_PARKED = 64;

export class PromptParking {
	private readonly queues = new Map<string, TurnInput[]>();

	park(conversationId: string, input: TurnInput, transport: TransportPort): void {
		const queue = this.queues.get(conversationId) ?? [];
		if (queue.length >= MAX_PARKED) {
			transport.send({
				type: "notice",
				level: "warning",
				text: "对话待发消息积压过多，这条没有排队。",
				textEn: "Too many pending messages for this conversation; this one was not queued.",
			});
			return;
		}
		this.queues.set(conversationId, [
			...queue,
			{
				...input,
				...(input.images?.length ? { images: [...input.images] } : {}),
				...(input.queuedImages?.length ? { queuedImages: [...input.queuedImages] } : {}),
				...(input.attachments?.length ? { attachments: [...input.attachments] } : {}),
			},
		]);

		transport.send({
			type: "prompt_queued",
			conversationId,
			text: input.visibleText ?? input.text,
			...(input.clientId ? { clientId: input.clientId } : {}),
		});
		transport.send({
			type: "notice",
			level: "info",
			text: "上下文压缩进行中：消息已排队，压缩结束后会自动发送。",
			textEn: "Context compaction in progress: message queued and will be sent when it finishes.",
		});
	}

	take(conversationId: string): TurnInput | undefined {
		const queue = this.queues.get(conversationId);
		this.queues.delete(conversationId);
		if (!queue?.length) return undefined;
		if (queue.length === 1) return queue[0];
		const images = queue.flatMap((input) => input.images ?? []);
		const queuedImages = queue.flatMap((input) => input.queuedImages ?? []);
		const attachments = queue.flatMap((input) => input.attachments ?? []);
		return {

			...(queue[0]?.clientId ? { clientId: queue[0].clientId } : {}),
			text: queue.map((input) => input.text).join("\n\n"),
			visibleText: queue.map((input) => input.visibleText ?? input.text).join("\n\n"),
			...(images.length ? { images } : {}),
			...(queuedImages.length ? { queuedImages } : {}),
			...(attachments.length ? { attachments } : {}),
		};
	}
}

export { isCompactionRejection } from "../domains/turns/gate.js";

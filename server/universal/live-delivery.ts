export type LiveDeliveryPlan = "inject" | "enqueue-steer" | "enqueue-follow-up" | "abort-resend";

export interface LiveDeliveryInput {
	isSlash: boolean;

	canInject: boolean;

	injectPreempts: boolean;

	pendingToolCalls: number;

	steerQueueDepth: number;

	followUpQueueDepth: number;

	steeringInFlight?: boolean;
}

export function planLiveDelivery(input: LiveDeliveryInput): LiveDeliveryPlan {
	const backlogged = input.steerQueueDepth > 0 || input.followUpQueueDepth > 0 || input.steeringInFlight === true;
	const toolsInFlight = input.pendingToolCalls > 0;

	if (input.canInject) {
		if (input.isSlash) return backlogged || toolsInFlight ? "enqueue-steer" : "abort-resend";

		if (toolsInFlight && input.injectPreempts) return "enqueue-steer";

		if (backlogged) return "enqueue-steer";
		return "inject";
	}

	// 无注入通道：排跟随队列（插队队列只在回合收口时被取出，对它没有消费者；#1268）。
	return backlogged || toolsInFlight ? "enqueue-follow-up" : "abort-resend";
}

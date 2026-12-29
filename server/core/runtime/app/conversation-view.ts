import type { SnapshotConversationView } from "../contracts/snapshot-view.js";
import type { NativeCliConversation, PlanState } from "../../../../shared/protocol.js";
import type { Conversation } from "../kernel/conversation/index.js";
import { isDraftEphemeral } from "../kernel/conversation/index.js";

export interface ConversationViewInputs {
	conv: Conversation;

	hostView: SnapshotConversationView;

	kernelStats?: SnapshotConversationView["stats"];

	kernelNativeCli?: NativeCliConversation;

	plan: PlanState | null;
}

export function projectConversationView(input: ConversationViewInputs): SnapshotConversationView {
	const { conv, hostView } = input;
	const stats = hostView.stats ?? input.kernelStats;
	const bot =
		hostView.bot ?? (conv.meta.botId ? { id: conv.meta.botId, name: conv.meta.botName ?? conv.meta.botId } : null);
	const nativeCli = hostView.nativeCli ?? input.kernelNativeCli;
	return {
		...hostView,
		isEphemeral: isDraftEphemeral(conv.meta.kind, conv.ephemeral),
		bot,
		plan: input.plan,
		...(stats ? { stats } : {}),
		...(nativeCli ? { nativeCli } : {}),
		...(conv.retry ? { retry: conv.retry } : {}),
	};
}

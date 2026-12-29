import { useCallback, useState, type JSX } from "react";
import { HandoffMenu, type HandoffRequest } from "../components/HandoffMenu";

type HandoffAnchor = { x: number; y: number };
type HandoffTarget = { conversationId: string; title: string; anchor: HandoffAnchor };

export function useHandoffMenu(input: {
	conversations: readonly { id: string; title: string }[];
	panelSend: (message: { type: "handoff_conversation"; id: string; engine: string; detailed?: boolean }) => void;
	currentEngine: string | undefined;
}): { open: (conversationId: string, anchor: HandoffAnchor) => void; element: JSX.Element | null } {
	const { conversations, panelSend, currentEngine } = input;
	const [target, setTarget] = useState<HandoffTarget | null>(null);

	const lang = typeof document !== "undefined" && document.documentElement.lang === "en" ? "en" : "zh";

	const open = useCallback(
		(conversationId: string, anchor: HandoffAnchor) => {
			const title = conversations.find((conv) => conv.id === conversationId)?.title ?? "";
			setTarget({ conversationId, title, anchor });
		},
		[conversations],
	);

	const send = useCallback(
		(request: HandoffRequest) => {
			panelSend({
				type: "handoff_conversation",
				id: request.conversationId,
				engine: request.engine,
				detailed: request.detailed,
			});
		},
		[panelSend],
	);

	const element = target ? (
		<HandoffMenu
			anchor={target.anchor}
			conversationId={target.conversationId}
			conversationTitle={target.title}
			currentEngine={currentEngine ?? ""}
			lang={lang}
			onSend={send}
			onClose={() => setTarget(null)}
		/>
	) : null;

	return { open, element };
}

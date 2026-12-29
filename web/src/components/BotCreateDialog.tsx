import { createPortal } from "react-dom";
import { LocalBots } from "./LocalBots";
import { openBotChat } from "../bot-chat";

export function BotCreateDialog({ onClose, cwd }: { onClose: () => void; cwd?: string | null }) {
	return createPortal(
		<LocalBots
			createOnly
			initialCwd={cwd ?? undefined}
			onCancel={onClose}
			onCreated={(bot) => {
				onClose();
				if (bot?.id) openBotChat(bot.id);
			}}
		/>,
		document.body,
	);
}

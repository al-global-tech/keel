import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { requestJson } from "../api-client";
import { useT } from "../i18n";
import { useEscapeKey } from "../shortcut-stack";
import { useOverlayZIndex } from "../overlay-stack";
import { LocalBots, type Bot } from "./LocalBots";
import "./agent-bots.css";

async function fetchBot(botId: string, signal: AbortSignal): Promise<Bot> {
	const data = await requestJson<{ bot?: Bot }>(`/api/device-center/local-bots/${encodeURIComponent(botId)}`, {
		signal,
	});
	if (!data.bot) throw new Error("Bot not found");
	return data.bot;
}

export function BotEditDialog({ botId, onClose }: { botId: string; onClose: () => void }) {
	const t = useT();
	const zIndex = useOverlayZIndex();
	const [bot, setBot] = useState<Bot | null>(null);
	const [error, setError] = useState("");

	useEscapeKey(onClose, !bot);

	useEffect(() => {
		const current = new AbortController();
		setBot(null);
		setError("");
		void fetchBot(botId, current.signal)
			.then((value) => {
				if (!current.signal.aborted) setBot(value);
			})
			.catch((cause) => {
				if (!current.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
			});
		return () => current.abort();
	}, [botId]);

	if (bot) return createPortal(<LocalBots editBot={bot} onCancel={onClose} onFinished={onClose} />, document.body);

	return createPortal(
		<div
			className="lp-memory-backdrop"
			role="dialog"
			aria-modal="true"
			aria-label={t("agentBotsMenuEdit")}
			style={{ zIndex }}
		>
			<div className="lp-memory-dialog">
				<header className="lp-memory-head">
					<strong>{t("agentBotsMenuEdit")}</strong>
					<button type="button" onClick={onClose}>
						{t("agentBotsMemoryClose")}
					</button>
				</header>
				{error ? (
					<p className="lp-memory-error" role="alert">
						{t("agentBotsFailed")}：{error}
					</p>
				) : (
					<p className="lp-memory-empty">{t("agentBotsLoading")}</p>
				)}
			</div>
		</div>,
		document.body,
	);
}

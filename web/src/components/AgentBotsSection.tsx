import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { FiChevronDown, FiChevronUp, FiCpu, FiSettings, FiUsers } from "react-icons/fi";
import { useFloatingPanel } from "../use-floating-panel";
import { HostIcon } from "../host-icon";
import { appSend, useEngineCapabilities } from "../app-globals";
import { useT, type Translate } from "../i18n";
import { DEVICE_GROUPS_CHANGED, deviceGroupRequest } from "./DeviceGroupSection";
import { openBotChat, openBotManagement } from "../bot-chat";
import { openContextMenu } from "../context-menu-state";
import { useUiEntryMenu } from "../ui-entry-menu";
import type { UiSlotEntry } from "../ui-slots";
import { referenceBotInComposer } from "../bot-reference";
import { requestBotAiDraftMode, requestBotCreate, subscribeBotCreateRequest } from "../bot-create";
import { focusComposer } from "../composer-bridge";
import { copyTextToClipboard } from "../use-copy-feedback";
import { requestMemoryOpen } from "../memory-open";
import { BotChatHistoryDialog } from "./BotChatHistoryDialog";
import { BotCreateDialog } from "./BotCreateDialog";
import { BotEditDialog } from "./BotEditDialog";
import "./agent-bots.css";

type BotRow = {
	id: string;
	name: string;
	enabled: boolean;
	deviceName?: string;
	online?: boolean;

	cwd?: string;

	busy?: boolean;

	local?: boolean;
};

function shortPath(path: string, max = 36): string {
	const value = path.replace(/[\\/]+$/, "");
	return value.length <= max ? value : `…${value.slice(1 - max)}`;
}

function rowHint(bot: BotRow, t: Translate): string {
	const parts = [t("agentBotsOpen", { name: bot.name })];
	if (bot.busy === true) parts.push(t("agentBotsBusyTip"));
	if (bot.cwd) parts.push(`${t("agentBotsWorkspace")}: ${shortPath(bot.cwd)}`);
	return parts.join("\n");
}

function openGroupCreate(): void {
	window.dispatchEvent(new CustomEvent("pi-web-ui:device-group-open", { detail: { create: true } }));
}

export function AgentBotsSection({
	active = true,
	activeBotId,
	cwd,
	botDraftPrompt,
	botDraftDefaultPrompt,
	entry,
}: {
	active?: boolean;

	entry?: UiSlotEntry;

	activeBotId?: string | null;

	cwd?: string | null;

	botDraftPrompt?: string;

	botDraftDefaultPrompt?: string;
}) {
	const t = useT();
	const openEntryMenu = useUiEntryMenu();
	const capabilities = useEngineCapabilities();
	const [bots, setBots] = useState<BotRow[] | null>(null);
	const [historyBot, setHistoryBot] = useState<BotRow | null>(null);

	const [editBotId, setEditBotId] = useState<string | null>(null);
	const [notice, setNotice] = useState("");

	const [manualOpen, setManualOpen] = useState(false);
	const [createMenuOpen, setCreateMenuOpen] = useState(false);
	const createMenuAnchor = useRef<HTMLButtonElement | null>(null);
	const createMenu = useFloatingPanel({
		open: createMenuOpen,
		anchor: createMenuAnchor,
		onClose: () => setCreateMenuOpen(false),
		side: "top",
		align: "right",
	});
	const [error, setError] = useState("");
	const [collapsed, setCollapsed] = useState(false);
	const [pending, setPending] = useState<string | null>(null);
	const generation = useRef(0);

	const load = useCallback(async () => {
		const token = ++generation.current;
		const controller = new AbortController();
		try {
			const panel = await deviceGroupRequest<{
				bots?: BotRow[];
			}>("bot-panel", controller.signal);
			if (token !== generation.current) return;
			setBots((panel.bots ?? []).filter((bot) => bot.enabled).sort((a, b) => a.name.localeCompare(b.name)));
			setError("");
		} catch (cause) {
			if (token !== generation.current) return;
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	}, []);

	useEffect(() => {
		if (!active) return;
		void load();
		const refresh = () => void load();
		window.addEventListener(DEVICE_GROUPS_CHANGED, refresh);
		window.addEventListener("pi-web-ui:device-bots-changed", refresh);
		return () => {
			window.removeEventListener(DEVICE_GROUPS_CHANGED, refresh);
			window.removeEventListener("pi-web-ui:device-bots-changed", refresh);
		};
	}, [active, load]);

	useEffect(() => subscribeBotCreateRequest(() => setManualOpen(true)), []);

	const startChat = useCallback((bot: BotRow, opts?: { fresh?: boolean }) => {
		setPending(bot.id);
		openBotChat(bot.id, opts);

		window.setTimeout(() => setPending(null), 400);
	}, []);

	const openBotMenu = useCallback(
		(event: ReactMouseEvent, bot: BotRow) => {
			event.preventDefault();
			event.stopPropagation();
			const items = [
				{ action: "chat", label: t("agentBotsMenuChat"), hint: undefined },
				{ action: "new-chat", label: t("agentBotsMenuNewChat"), hint: t("agentBotsMenuNewChatTip") },
				{ action: "reference", label: t("agentBotsMenuReference"), hint: t("agentBotsMenuReferenceTip") },
				{ action: "history", label: t("agentBotsMenuHistory"), hint: t("agentBotsMenuHistoryTip") },
				{ action: "edit", label: t("agentBotsMenuEdit"), hint: undefined },
				{ action: "manage", label: t("agentBotsMenuManage"), hint: undefined },
				{ action: "memory", label: t("agentBotsMenuMemory"), hint: undefined },
				{ action: "copy-id", label: t("agentBotsMenuCopyId"), hint: undefined },
			] as const;
			const entries: UiSlotEntry[] = items.map((item, index) => ({
				id: `host:bot-${item.action}`,
				slot: "contextmenu.bot",
				source: "host",
				label: item.label,
				...(item.hint ? { hint: item.hint } : {}),
				kind: "action",
				action: item.action,
				order: (index + 1) * 10,
				align: "start",
				hidden: false,
				userOverrides: [],
				arrangedBy: [],
			}));
			openContextMenu({
				x: event.clientX,
				y: event.clientY,
				slot: "contextmenu.bot",
				target: { id: bot.id, kind: "agent-bot", label: bot.name },
				entries,
				onHostAction: (entry) => {
					if (entry.action === "chat") void startChat(bot);
					else if (entry.action === "new-chat") void startChat(bot, { fresh: true });
					else if (entry.action === "reference") referenceBotInComposer({ botId: bot.id, name: bot.name });
					else if (entry.action === "edit") setEditBotId(bot.id);
					else if (entry.action === "manage") openBotManagement();
					else if (entry.action === "memory") requestMemoryOpen(`bot/${bot.id}`);
					else if (entry.action === "history") setHistoryBot(bot);
					else if (entry.action === "copy-id") void copyTextToClipboard(bot.id);
				},
			});
		},
		[startChat, t],
	);

	return (
		<section className="lp-bots-section" aria-label={t("agentBotsTitle")} aria-busy={!bots && !error}>
			<div
				className="lp-bots-header"

				onContextMenu={entry ? (event) => openEntryMenu(event, entry) : undefined}
			>
				<button
					type="button"
					className="lp-bots-toggle"
					aria-expanded={!collapsed}
					aria-label={collapsed ? t("agentBotsExpand") : t("agentBotsCollapse")}
					onClick={() => setCollapsed((value) => !value)}
				>
					<FiCpu aria-hidden="true" />
					<span className="lp-bots-title">{t("agentBotsTitle")}</span>
					{botCount(bots) > 0 && <span className="lp-bots-count">{botCount(bots)}</span>}
					{}
					<span className="lp-section-chevron" aria-hidden="true">
						{collapsed ? <FiChevronDown /> : <FiChevronUp />}
					</span>
				</button>
				<div className="lp-bots-actions">
					<button
						type="button"
						className="lp-bots-group"
						title={t("createGroup")}
						aria-label={t("createGroup")}
						onClick={openGroupCreate}
					>
						<FiUsers aria-hidden="true" />
					</button>
					<button
						type="button"
						className="lp-bots-manage"
						title={t("agentBotsManageTip")}
						aria-label={t("agentBotsManage")}
						onClick={openBotManagement}
					>
						<FiSettings aria-hidden="true" />
					</button>
					<div className="lp-bots-create-wrap">
						<button
							type="button"
							ref={createMenuAnchor}
							className="lp-bots-import"
							title={t("agentBotsCreateTitle")}
							aria-label={t("agentBotsCreateTitle")}
							aria-expanded={createMenuOpen}
							aria-haspopup="menu"
							onClick={() => setCreateMenuOpen((value) => !value)}
						>
							＋
						</button>
						{createMenuOpen &&
							createPortal(
								<div ref={createMenu.panelRef} className="lp-bots-create-menu" style={createMenu.style} role="menu">
									<button
										type="button"
										role="menuitem"
										onClick={() => {
											setCreateMenuOpen(false);
											const useEphemeral = capabilities.ephemeralChat !== false;
											appSend(useEphemeral ? { type: "new_chat", ephemeral: true } : { type: "new_chat" });
											requestBotAiDraftMode();
											focusComposer();
										}}
									>
										{t("agentBotsCreateAi")}
									</button>
									<button
										type="button"
										role="menuitem"
										onClick={() => {
											setCreateMenuOpen(false);
											requestBotCreate();
										}}
									>
										{t("agentBotsCreateManual")}
									</button>
								</div>,
								document.body,
							)}
					</div>
				</div>
			</div>
			{}
			<div className="lp-bots-scroll">
				{!collapsed && (
					<div className="lp-bots-body">
						{notice && <p className="lp-bots-notice">{notice}</p>}
						{error && (
							<div className="lp-bots-error">
								<span>{t("agentBotsFailed")}</span>
								<button type="button" onClick={() => void load()}>
									{t("agentBotsRetry")}
								</button>
							</div>
						)}
						{!error && !bots && <p className="lp-bots-empty">{t("agentBotsLoading")}</p>}
						{!error && bots && bots.length === 0 && <p className="lp-bots-empty">{t("agentBotsEmpty")}</p>}
						{(bots ?? []).map((bot) => {

							const isActive = activeBotId === bot.id;
							return (
								<div key={bot.id} className="lp-bot-item" onContextMenu={(event) => openBotMenu(event, bot)}>
									<button
										type="button"
										className={`lp-bot-row${isActive ? " is-active" : ""}`}
										title={rowHint(bot, t)}
										aria-pressed={isActive}
										disabled={pending !== null}
										onClick={() => void startChat(bot)}
									>
										<span className={`lp-bot-avatar${bot.online ? " is-online" : ""}`} aria-hidden="true">
											{bot.name.slice(0, 1).toUpperCase()}
										</span>
										<span className="lp-bot-meta">
											<span className="lp-bot-name">{bot.name}</span>
											<span className="lp-bot-sub">
												{pending === bot.id
													? t("agentBotsStarting")
													: bot.online === false
														? t("agentBotsOffline")
														: (bot.deviceName ?? "Bot")}
											</span>
										</span>
										{bot.busy === true && (
											<span className="lp-bot-busy" title={t("agentBotsBusyTip")}>
												{t("agentBotsBusy")}
											</span>
										)}
									</button>
									<button
										type="button"
										className="lp-bot-memory"
										title={t("agentBotsMemoryTip")}
										aria-label={t("agentBotsMemory")}
										onClick={() => requestMemoryOpen(`bot/${bot.id}`)}
									>
										<HostIcon name="brain" />
									</button>
								</div>
							);
						})}
					</div>
				)}
			</div>
			{historyBot && (
				<BotChatHistoryDialog botId={historyBot.id} botName={historyBot.name} onClose={() => setHistoryBot(null)} />
			)}
			{editBotId && <BotEditDialog botId={editBotId} onClose={() => setEditBotId(null)} />}
			{manualOpen && <BotCreateDialog cwd={cwd} onClose={() => setManualOpen(false)} />}
		</section>
	);
}

function botCount(bots: BotRow[] | null): number {
	return bots?.length ?? 0;
}

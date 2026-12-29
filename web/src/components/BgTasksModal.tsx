import { useEffect, useMemo, useRef, useState } from "react";
import { FiChevronDown, FiChevronRight, FiLayers, FiRefreshCw, FiSquare, FiX } from "react-icons/fi";
import { JOB_TASK_PREFIX } from "../../../shared/protocol-background.js";
import type { BgServer, UiPluginInfo } from "../types";
import type { BgTaskEntry } from "../bg-task-entry";
import { bgTaskStatusDotClass, bgTaskStatusKey } from "../bg-task-entry";
import { normalizeBgTaskStatus, type BgTaskStatus } from "../bg-task-list";
import { requestJson } from "../api-client";
import { openFilePreview } from "../file-preview-bridge";
import { useI18n, useT } from "../i18n";
import { appSend } from "../app-globals";
import { buildUiSlots, withPluginViewItems, type UiSlotEntry } from "../ui-slots";
import { Modal } from "./Modal";
import { PluginPage } from "./PluginPage";

interface BgTasksModalProps {
	servers: BgServer[];

	clientId?: string;

	tasks?: BgTaskEntry[];
	onClearFinished?: () => void;
	onClearTask?: (taskId: string) => void;
	onClose: () => void;
	plugins?: UiPluginInfo[];
	epoch?: number;
	send?: (msg: { type: "plugin_message"; pluginId: string; payload: unknown }) => void;
	onUiAction?: (item: UiSlotEntry) => void;
	autoCleanupMin?: number;
}

function formatSince(since: number, t: ReturnType<typeof useT>): string {
	const ms = Math.max(0, Date.now() - since);
	const min = Math.floor(ms / 60_000);
	if (min < 1) return t("bgTaskJustNow");
	if (min < 60) return t("bgTaskMinutes", { n: min });
	const hr = Math.floor(min / 60);
	if (hr < 24) return t("bgTaskHours", { n: hr });
	return t("bgTaskDays", { n: Math.floor(hr / 24) });
}

function kindOf(s: BgServer): "plugin" | "job" {
	return s.kind === "job" ? "job" : "plugin";
}

function rowIdOf(s: BgServer): string {
	return s.taskId ?? s.plugin ?? s.name ?? String(s.since);
}

export function BgTasksModal({
	servers,
	clientId,
	tasks = [],
	onClearFinished,
	onClearTask,
	onClose,
	plugins = [],
	epoch = 0,
	send,
	onUiAction,
	autoCleanupMin = 0,
}: BgTasksModalProps) {
	const t = useT();
	const { locale } = useI18n();

	useEffect(() => {
		appSend({ type: "list_bg_servers" });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const taskIds = useMemo(() => new Set(tasks.map((task) => task.id)), [tasks]);
	const visibleServers = useMemo(
		() =>
			servers.filter((server) => {
				if (kindOf(server) !== "job" || !server.taskId) return true;
				const id = server.taskId.startsWith(JOB_TASK_PREFIX)
					? server.taskId.slice(JOB_TASK_PREFIX.length)
					: server.taskId;
				return !taskIds.has(id);
			}),
		[servers, taskIds],
	);

	const jobStatusOf = (s: BgServer): BgTaskStatus =>
		kindOf(s) === "job" ? (normalizeBgTaskStatus(s.status) ?? "running") : "running";
	const runningCount = useMemo(
		() => servers.filter((s) => (kindOf(s) === "job" ? jobStatusOf(s) === "running" : true)).length,
		[servers],
	);

	const pluginPanels = useMemo(() => {
		const slots = buildUiSlots(withPluginViewItems(plugins), {
			locale,
			t: (key: string) => t(key as Parameters<typeof t>[0]),
		});
		return (slots["tasks.panel"] ?? []).filter((e) => !e.hidden && e.source !== "host" && e.kind !== "divider");
	}, [plugins, locale, t]);

	const [stopping, setStopping] = useState<Set<string>>(new Set());

	const [stoppingAll, setStoppingAll] = useState(false);
	const [liveLogTarget, setLiveLogTarget] = useState<{ rowKey: string; id: string; label: string } | null>(null);
	const [liveLogText, setLiveLogText] = useState("");
	const [liveLogStatus, setLiveLogStatus] = useState<string>("running");
	const [liveLogError, setLiveLogError] = useState<string | null>(null);
	const [stdinInput, setStdinInput] = useState("");
	const liveLogOffsetRef = useRef<number | null>(null);
	const liveLogPreRef = useRef<HTMLPreElement | null>(null);

	const toggleLiveLog = (rowKey: string, id: string, label: string) => {
		setLiveLogTarget((prev) => (prev?.rowKey === rowKey ? null : { rowKey, id, label }));
	};

	const renderLiveLogPanel = (rowKey: string) => {
		if (!liveLogTarget || liveLogTarget.rowKey !== rowKey) return null;
		return (
			<div className="bg-task-live-log" onClick={(e) => e.stopPropagation()}>
				{liveLogError ? (
					<div className="bg-task-run-error">{liveLogError}</div>
				) : (
					<pre ref={liveLogPreRef} className="bg-task-live-pre mono">
						{liveLogText || "..."}
					</pre>
				)}
				{liveLogStatus === "running" && (
					<form
						className="bg-task-live-input"
						onSubmit={(e) => {
							e.preventDefault();
							void sendStdin();
						}}
					>
						<input
							type="text"
							className="bg-task-stdin-field mono"
							placeholder="stdin..."
							value={stdinInput}
							onChange={(e) => setStdinInput(e.target.value)}
						/>
						<button type="submit" className="btn bg-task-btn sm" disabled={!stdinInput}>
							Send
						</button>
					</form>
				)}
			</div>
		);
	};

	useEffect(() => {

		if (!liveLogTarget || !clientId) return;
		let cancelled = false;
		liveLogOffsetRef.current = null;
		setLiveLogText("");
		setLiveLogStatus("running");
		setLiveLogError(null);

		const endpoint = `/api/bg-tasks/${encodeURIComponent(liveLogTarget.id)}/log`;
		const poll = async () => {
			try {
				const offset = liveLogOffsetRef.current;
				const params = new URLSearchParams({ clientId });
				if (offset !== null) params.set("offset", String(offset));
				const res = await requestJson<{ text: string; next: number; pending?: number; status: string }>(
					`${endpoint}?${params.toString()}`,
				);
				if (cancelled) return;
				liveLogOffsetRef.current = res.next;
				setLiveLogStatus(res.status);
				if (res.text) {
					setLiveLogText((prev) => {
						const combined = offset === null ? res.text : prev + res.text;
						return combined.length > 100_000 ? combined.slice(-100_000) : combined;
					});
				}

				if (res.status !== "running" && !res.pending) {
					clearInterval(timer);
				}
			} catch (err) {
				if (!cancelled) {
					setLiveLogError(err instanceof Error ? err.message : String(err));
					clearInterval(timer);
				}
			}
		};

		void poll();
		const timer = setInterval(() => void poll(), 800);
		return () => {
			cancelled = true;
			clearInterval(timer);
		};
	}, [liveLogTarget, clientId]);

	useEffect(() => {
		const el = liveLogPreRef.current;
		if (el) el.scrollTop = el.scrollHeight;
	}, [liveLogText]);

	const sendStdin = async () => {
		if (!liveLogTarget || !stdinInput) return;
		const payload = `${stdinInput}\n`;
		setStdinInput("");
		try {
			await requestJson(
				`/api/bg-tasks/${encodeURIComponent(liveLogTarget.id)}/input?${new URLSearchParams({ clientId: clientId ?? "" }).toString()}`,
				{ body: { input: payload } },
			);
		} catch (err) {
			setLiveLogError(err instanceof Error ? err.message : String(err));
		}
	};

	const stopTask = (token: string, dispatch: () => void) => {
		setStopping((prev) => new Set(prev).add(token));
		dispatch();

		if (!token.startsWith("job:")) {
			appSend({ type: "list_bg_servers" });
			setTimeout(() => appSend({ type: "list_bg_servers" }), 1500);
			setTimeout(() => appSend({ type: "list_bg_servers" }), 4000);
		}

		setTimeout(() => {
			setStopping((prev) => {
				const next = new Set(prev);
				next.delete(token);
				return next;
			});
		}, 8000);
	};
	const stopServer = (s: BgServer) => {
		stopTask(rowIdOf(s), () => appSend({ type: "kill_background_server", taskId: s.taskId }));
	};

	const forgetRow = (s: BgServer) => {
		if (s.taskId) appSend({ type: "forget_bg_job", taskId: s.taskId });
	};
	const clearRow = (s: BgServer) => {
		forgetRow(s);
		appSend({ type: "list_bg_servers" });
	};

	const stopAll = () => {
		setStoppingAll(true);
		appSend({ type: "kill_background_servers" });
		for (const s of servers) {
			if (kindOf(s) === "job" && jobStatusOf(s) !== "running") forgetRow(s);
		}

		onClearFinished?.();

		appSend({ type: "list_bg_servers" });
		setTimeout(() => appSend({ type: "list_bg_servers" }), 1500);
		setTimeout(() => appSend({ type: "list_bg_servers" }), 4000);
		setTimeout(() => setStoppingAll(false), 8000);
	};

	return (
		<Modal className="bg-task-modal bg-task-modal-a" onClose={onClose} showCloseButton={false}>
			<div className="bg-task-head">
				<div className="bg-task-title">
					<FiLayers aria-hidden />
					<span>{t("bgTasks")}</span>
					{servers.length > 0 && (
						<em className="bg-task-count">
							{servers.length === runningCount
								? `${servers.length} ${t("bgTaskRunning")}`
								: `${runningCount} ${t("bgTaskRunning")} · ${servers.length}`}
						</em>
					)}
				</div>
				<div className="bg-task-head-actions">
					<button
						type="button"
						className="bg-task-icon-btn"
						title={t("bgTaskRefresh")}
						onClick={() => appSend({ type: "list_bg_servers" })}
					>
						<FiRefreshCw />
					</button>
					<button type="button" className="bg-task-icon-btn" title={t("close")} onClick={onClose}>
						<FiX />
					</button>
				</div>
			</div>

			<div className="bg-task-body">
				{visibleServers.length === 0 && tasks.length === 0 ? (
					<div className="bg-task-empty">
						<FiLayers />
						<span>{t("bgTasksEmpty")}</span>
						<small>{t("bgTasksDesc")}</small>
					</div>
				) : null}

				{tasks.length > 0 && (
					<div className="bg-task-chat">
						<div className="bg-task-kicker">
							<span>{t("bgTaskChatTitle")}</span>
							<span className="sp" />
							<button
								type="button"
								className="btn bg-task-btn ghost sm"
								disabled={tasks.every((task) => task.status === "running")}
								title={t("bgTaskClearFinished")}
								onClick={onClearFinished}
							>
								{t("bgTaskClearFinished")}
							</button>
						</div>
						<div className="bg-task-running">
							{tasks.map((task) => {
								const jobId = task.taskId ?? task.id;
								const rowKey = `chat:${task.id}`;
								const expanded = liveLogTarget?.rowKey === rowKey;
								return (
									<div
										key={task.id}
										className={`bg-task-run-card ${jobId ? "expandable" : ""} ${expanded ? "expanded" : ""}`}
										title={task.command || undefined}
										onClick={() => {
											if (jobId) toggleLiveLog(rowKey, jobId, task.name);
										}}
									>
										<div className="bg-task-run-row">
											<span className={bgTaskStatusDotClass(task.status)} aria-hidden />
											<div className="bg-task-run-main">
												<div className="bg-task-run-name">{task.name}</div>
												<div className="bg-task-run-sub">
													<span className={`bgn-status ${task.status}`}>{t(bgTaskStatusKey(task.status))}</span>
													<span className="bg-task-cwd mono">{task.id}</span>
													{task.exitCode !== undefined && task.status !== "completed" ? (
														<span>{t("exitCode", { code: task.exitCode })}</span>
													) : null}
												</div>
												{task.outputPath ? (
													<button
														type="button"
														className="bg-task-run-path mono"
														title={`${t("bgTaskOpenOutput")}\n${task.outputPath}`}
														onClick={(e) => {
															e.stopPropagation();
															openFilePreview({
																path: task.outputPath,
																name: task.outputPath.split(/[\\/]/).pop() || task.name,
															});
														}}
													>
														{task.outputPath}
													</button>
												) : null}
												{task.error ? <div className="bg-task-run-error">{task.error}</div> : null}
											</div>
											<div className="bg-task-run-actions" onClick={(e) => e.stopPropagation()}>
												{jobId && (
													<button
														type="button"
														className="bg-task-live-btn"
														aria-expanded={expanded}
														title={t("bgTaskOpenOutput")}
														onClick={() => toggleLiveLog(rowKey, jobId, task.name)}
													>
														{expanded ? <FiChevronDown /> : <FiChevronRight />}
													</button>
												)}
												{}
												{task.status === "running" ? (
													task.taskId ? (
														<button
															type="button"
															className="btn bg-task-btn danger sm"
															disabled={stopping.has(task.taskId)}
															onClick={() =>
																stopTask(task.taskId!, () =>
																	appSend({ type: "kill_background_server", taskId: task.taskId }),
																)
															}
														>
															{stopping.has(task.taskId) ? t("bgTaskStopping") : t("bgTaskStop")}
														</button>
													) : null
												) : (
													<button
														type="button"
														className="bg-task-icon-btn"
														title={t("bgTaskClearOne")}
														aria-label={t("bgTaskClearOne")}
														onClick={() => onClearTask?.(task.id)}
													>
														<FiX />
													</button>
												)}
											</div>
										</div>
										{renderLiveLogPanel(rowKey)}
									</div>
								);
							})}
						</div>
					</div>
				)}

				{visibleServers.length > 0 && (
					<div className="bg-task-running">
						{visibleServers.map((s) => {
							const kind = kindOf(s);
							const isPlugin = kind === "plugin";
							const isJob = kind === "job";
							const jobStatus = jobStatusOf(s);
							const finishedJob = isJob && jobStatus !== "running";
							const key = rowIdOf(s);
							const label = isPlugin ? s.plugin : s.name || t("bgTaskJobKind");
							const meta = [
								s.name && !isJob ? s.name : null,
								isPlugin && s.status ? s.status : null,
								finishedJob ? t(bgTaskStatusKey(jobStatus)) : null,
								finishedJob && s.exitCode !== undefined && s.exitCode !== null ? `exit=${s.exitCode}` : null,
								finishedJob ? null : t("bgTaskSince") + " " + formatSince(s.since, t),
								!isPlugin && s.pid ? `${t("bgTaskPid")} ${s.pid}` : null,
							]
								.filter(Boolean)
								.join(" · ");
							const rowKey = `srv:${key}`;
							const jobId = isJob ? s.taskId : undefined;
							const expanded = Boolean(jobId && liveLogTarget?.rowKey === rowKey);
							return (
								<div
									key={key}
									className={`bg-task-run-card ${jobId ? "expandable" : ""} ${expanded ? "expanded" : ""}`}
									title={s.command || undefined}
									onClick={() => {
										if (jobId) toggleLiveLog(rowKey, jobId, label ?? jobId);
									}}
								>
									<div className="bg-task-run-row">
										<span className={isJob ? bgTaskStatusDotClass(jobStatus) : "bg-task-dot"} aria-hidden />
										<div className="bg-task-run-main">
											<div className="bg-task-run-name">{label}</div>
											<div className="bg-task-run-sub">{meta}</div>
										</div>
										<div className="bg-task-run-actions" onClick={(e) => e.stopPropagation()}>
											{jobId && (
												<button
													type="button"
													className="bg-task-live-btn"
													aria-expanded={expanded}
													title={t("bgTaskOpenOutput")}
													onClick={() => toggleLiveLog(rowKey, jobId, label ?? jobId)}
												>
													{expanded ? <FiChevronDown /> : <FiChevronRight />}
												</button>
											)}
											{isJob && !finishedJob && (
												<button
													type="button"
													className="bg-task-icon-btn"
													title={t("bgTaskRestart")}
													onClick={() => appSend({ type: "restart_bg_job", taskId: s.taskId ?? "" })}
												>
													<FiRefreshCw />
												</button>
											)}
											{finishedJob ? (
												<button
													type="button"
													className="btn bg-task-btn sm"
													title={t("bgTaskClearOne")}
													onClick={() => clearRow(s)}
												>
													{t("bgTaskClearOne")}
												</button>
											) : (
												<button
													type="button"
													className="btn bg-task-btn danger sm"
													disabled={stopping.has(rowIdOf(s))}
													onClick={() => stopServer(s)}
												>
													{stopping.has(rowIdOf(s)) ? t("bgTaskStopping") : t("bgTaskStop")}
												</button>
											)}
										</div>
									</div>
									{renderLiveLogPanel(rowKey)}
								</div>
							);
						})}
					</div>
				)}

				{pluginPanels.map((entry) => {
					const plugin = plugins.find((p) => p.id === entry.source.slice("plugin:".length));
					if (entry.kind === "view") {
						if (!plugin) return null;
						return (
							<div key={entry.id} className="bg-task-plugin-panel">
								<PluginPage plugin={plugin} epoch={epoch} send={send ?? (() => {})} />
							</div>
						);
					}
					return (
						<button
							key={entry.id}
							type="button"
							className="btn"
							title={entry.hint ?? entry.label}
							onClick={() => onUiAction?.(entry)}
						>
							{entry.label}
						</button>
					);
				})}
			</div>

			<div className="bg-task-foot">
				<label className="bg-task-cleanup" title={t("bgTaskCleanupHint")}>
					<span>{t("bgTaskCleanup")}</span>
					<select
						className="bg-task-select"
						value={String(autoCleanupMin)}
						onChange={(e) => appSend({ type: "set_settings", bgAutoCleanupMin: Number(e.target.value) })}
					>
						<option value="0">{t("bgTaskCleanupOff")}</option>
						{[15, 30, 60, 120].map((m) => (
							<option key={m} value={String(m)}>
								{t("bgTaskCleanupMinutes", { n: m })}
							</option>
						))}
					</select>
				</label>
				{}
				<button
					type="button"
					className="btn bg-task-btn ghost sm"
					title={t("bgTaskCleanupNowHint")}
					onClick={() => appSend({ type: "clean_bg_leftovers" })}
				>
					{t("bgTaskCleanupNow")}
				</button>
				<span className="sp" />
				{}
				<button
					type="button"
					className="btn bg-task-btn ghost danger sm"
					disabled={stoppingAll || (visibleServers.length === 0 && tasks.length === 0)}
					title={t("bgTaskStopAll")}
					onClick={stopAll}
				>
					<FiSquare aria-hidden /> {stoppingAll ? t("bgTaskStopping") : t("bgTaskStopAll")}
				</button>
			</div>
		</Modal>
	);
}

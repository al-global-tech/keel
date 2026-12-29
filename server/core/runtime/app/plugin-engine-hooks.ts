import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type {
	PluginChatRequest,
	PluginConversationQuery,
	PluginConversationSnapshot,
	PluginNewChatRequest,
	PluginRunEvent,
	PluginToolEvent,
} from "../contracts/plugin.js";
import { normalizeConversationDeliverySpec, type ConversationDeliveryBindingInput } from "../conversation-delivery.js";
import { CHANNEL_CUSTOM_TYPE, channelOfEntries, normalizeChannelName } from "../channel-marker.js";
import {
	AGENT_PROFILE_CUSTOM_TYPE,
	normalizeConversationAgentProfile,
	sameConversationAgentProfile,
} from "../agent-profile.js";
import type { DispatchSession } from "../engine-service.js";
import type { ClientRuntime } from "./client-runtime.js";
import type { Conversation } from "../kernel/conversation/index.js";
import { projectSessionMessages, projectStreamingMessage } from "../adapters/sdk/view.js";
import { statsOfSession } from "../adapters/sdk/session-stats.js";
import { QuiesceRejectedError } from "../contracts/quiesce.js";
import { PluginTurnTimer, lastAssistantOutcome, lastAssistantText } from "../plugin-run-timing.js";
import { modelKeyOf, parseModelId } from "../domains/models/project-memory.js";

async function applyPluginModel(runtime: ClientRuntime, conv: Conversation, modelId: string): Promise<void> {
	const session = runtime.options.sessions?.get?.(conv.id)?.session;
	const before = modelKeyOf(session?.model);
	await runtime.handlers().setModel(modelId, { remember: false });
	const wanted = parseModelId(modelId);
	const after = modelKeyOf(session?.model);

	const unchanged = before && after ? before.provider === after.provider && before.id === after.id : before === after;
	const isTarget = Boolean(wanted && after && after.provider === wanted.provider && after.id === wanted.id);
	if (session && !isTarget && unchanged) {
		throw new Error(`模型切换失败：${modelId}（模型不存在、供应商未注册或该供应商没有可用凭据）`);
	}
}

export function modelChangeKey(snap: { clientId: string; conversationId: string; model?: string }): string {
	return `${snap.clientId}\u0000${snap.conversationId}\u0000${snap.model ?? ""}`;
}

export function pickLatestClientSnapshot<T extends { isSubagent: boolean; at: number }>(
	snapshots: Iterable<T | null | undefined>,
): T | null {
	let best: T | null = null;
	for (const s of snapshots) {
		if (!s || s.isSubagent) continue;
		if (!best || s.at > best.at) best = s;
	}
	return best;
}

export function snapshotForConversation(runtime: ClientRuntime, conv: Conversation): PluginConversationSnapshot | null {
	const opened = runtime.options.sessions?.get(conv.id);
	const session = opened?.session;
	let stats = {
		totalMessages: 0,
		tokens: { input: 0, output: 0, total: 0 },
		cost: 0,
	};
	if (session) {
		try {
			const s = statsOfSession(session);
			if (s) {
				stats = {
					totalMessages: s.totalMessages,
					tokens: s.tokens,
					cost: (session as any).getSessionStats?.()?.cost ?? 0,
				};
			}
		} catch {}
	}
	const curModel = session?.model as { provider?: string; id?: string } | undefined;
	const modelId =
		curModel && typeof curModel === "object" && curModel.provider && curModel.id
			? `${curModel.provider}/${curModel.id}`
			: undefined;
	const sessionFile = opened?.sessionFile ?? conv.meta.sessionFile;
	const sessionDir =
		(opened?.session as any)?.sessionManager?.getSessionDir?.() ?? (sessionFile ? dirname(sessionFile) : undefined);
	return {
		clientId: runtime.clientId,
		conversationId: conv.id,
		isSubagent: Boolean(conv.meta.kind === "subagent"),
		sessionId: opened?.sessionId ?? conv.meta.sessionFile ?? conv.id,
		...(sessionFile ? { sessionFile } : {}),
		...(sessionDir ? { sessionDir } : {}),
		title: conv.meta.title,
		...(modelId ? { model: modelId } : {}),

		engine: "pi",
		at: conv.meta.lastActiveAt,
		isStreaming: session?.isStreaming ?? conv.phase === "running",
		messages: projectSessionMessages(session, conv),
		streamingMessage: projectStreamingMessage(session),
		stats,
	};
}

export function readConversationForPlugins(
	runtimes: ReadonlyMap<string, ClientRuntime>,
	opts?: PluginConversationQuery,
): PluginConversationSnapshot | null {
	const want = (opts?.clientId ?? "").trim();
	if (want) {
		const runtime = runtimes.get(want);
		if (runtime) {
			try {
				const conv = runtime.registry.activeConv() ?? runtime.registry.list().at(-1);
				if (conv) {
					const snap = snapshotForConversation(runtime, conv);
					if (snap) return snap;
				}
			} catch {}
		}
	}
	const snaps: PluginConversationSnapshot[] = [];
	for (const runtime of runtimes.values()) {
		try {
			const conv = runtime.registry.activeConv() ?? runtime.registry.list().at(-1);
			if (conv) {
				const s = snapshotForConversation(runtime, conv);
				if (s) snaps.push(s);
			}
		} catch {}
	}
	return pickLatestClientSnapshot(snaps);
}

export function notifyPluginModelChange(
	engine: {
		onClientModelChanged?: ((snap: PluginConversationSnapshot) => void) | undefined;
	},
	modelKeys: Map<string, string>,
	runtimes: ReadonlyMap<string, ClientRuntime>,
	clientId: string,
	conversationId: string,
): void {
	if (!engine.onClientModelChanged) return;
	try {
		const snap = readConversationForPlugins(runtimes, { clientId });
		if (!snap || snap.conversationId !== conversationId) return;
		const key = modelChangeKey(snap);
		if (modelKeys.get(snap.conversationId) === key) return;
		modelKeys.set(snap.conversationId, key);
		engine.onClientModelChanged(snap);
	} catch (err) {
		console.error("[core-engine] onClientModelChanged failed:", err);
	}
}

export function pickPluginClient(runtimes: ReadonlyMap<string, ClientRuntime>): DispatchSession | undefined {
	let fallback: ClientRuntime | undefined;
	for (const runtime of runtimes.values()) {
		if (!fallback) fallback = runtime;
		try {
			if (runtime.registry.list().length > 0) {
				fallback = runtime;
				break;
			}
		} catch {}
	}
	if (!fallback) return undefined;
	const runtime = fallback;
	const handlers = runtime.handlers();
	return Object.assign(Object.create(handlers), {
		listRunningForPlugins(): Array<{
			id: string;
			title: string;
			cwd: string;
			kind: "running";
			isStreaming: boolean;
		}> {
			return runtime.registry.list().map((conv) => {
				const opened = runtime.options.sessions?.get(conv.id);
				return {
					id: conv.id,
					title: conv.meta.title,
					cwd: conv.meta.cwd,
					kind: "running" as const,
					isStreaming: opened?.session.isStreaming ?? conv.phase === "running",
				};
			});
		},
		async listHistoryForPlugins(_limit = 50) {
			return [];
		},
		async searchForPlugins(query: string, limit = 20) {
			const q = query.trim().toLowerCase();
			if (!q) return [];
			return runtime.registry
				.list()
				.filter((c) => c.meta.title.toLowerCase().includes(q))
				.slice(0, limit)
				.map((c) => ({ id: c.id, title: c.meta.title }));
		},
		async writeForPlugins(id: string, text: string) {
			const conv = runtime.registry.get(id);
			if (!conv) return { ok: false, error: `未知对话：${id}` };
			if (id !== runtime.registry.activeId()) await handlers.switchConversation(id);
			await handlers.prompt(text);
			return { ok: true };
		},
		async listModelsForPlugins() {
			return [];
		},
		async steerForPlugins(id: string, text: string) {
			const trimmed = text.trim();
			if (!trimmed) return { ok: false, error: "空消息" };
			const conv = runtime.registry.get(id);
			if (!conv) return { ok: false, error: `未知对话：${id}` };
			try {
				await runtime.noteConversation(id, trimmed);
				return { ok: true };
			} catch (err) {
				return { ok: false, error: (err as Error).message };
			}
		},
		async abortForPlugins(id?: string) {
			if (id) {
				const conv = runtime.registry.get(id);
				if (!conv) return { ok: false, error: `未知对话：${id}` };
				const opened = runtime.options.sessions?.get(id);
				await opened?.session.abort?.();
				return { ok: true };
			}
			await handlers.abort();
			return { ok: true };
		},
	});
}

export function subscribePluginSessionEvents(options: {
	session: any;
	conv: Conversation;
	clientId: string;
	sessionId?: string;
	onChange: () => void;
	onToolEvent?: ((ev: PluginToolEvent) => void) | undefined;
	onRunEvent?: ((ev: PluginRunEvent) => void) | undefined;
}): () => void {
	if (!options.session?.subscribe) return () => {};
	const toolStarts = new Map<string, number>();

	const identity: {
		conversationId: string;
		clientId?: string;
		controllerId?: string;
		sessionId?: string;
		sessionFile?: string;
	} = { conversationId: options.conv.id };
	const syncIdentity = () => {
		const sessionFile = options.conv.meta.sessionFile;
		identity.conversationId = options.conv.meta.id ?? options.conv.id;
		identity.clientId = options.conv.meta.clientId ?? options.clientId;
		const controller = options.conv.controller?.holder;
		if (controller) identity.controllerId = controller;
		else delete identity.controllerId;

		identity.sessionId = sessionFile ?? options.sessionId;
		if (sessionFile) identity.sessionFile = sessionFile;
		else delete identity.sessionFile;
		return identity;
	};
	syncIdentity();
	const turnTimer = new PluginTurnTimer((event) => options.onRunEvent?.(event), identity);
	const unsubscribe = options.session.subscribe((event: any) => {
		try {
			options.onChange();
			if (!event || typeof event !== "object") return;
			const now = Date.now();
			const live = syncIdentity();
			const id = {
				conversationId: live.conversationId,
				clientId: live.clientId,
				...(live.controllerId ? { controllerId: live.controllerId } : {}),
				sessionId: live.sessionId,
				...(live.sessionFile ? { sessionFile: live.sessionFile } : {}),
			};
			switch (event.type) {
				case "tool_execution_start": {
					if (event.toolCallId) toolStarts.set(event.toolCallId, now);
					options.onToolEvent?.({
						phase: "start",
						toolName: event.toolName,
						conversationId: live.conversationId,
						toolCallId: event.toolCallId,
					});
					let argsText: string | undefined;
					if (event.args !== undefined) {
						try {
							argsText = JSON.stringify(event.args);
						} catch {}
					}
					options.onRunEvent?.({
						type: "tool_start",
						...id,
						toolCallId: event.toolCallId,
						toolName: event.toolName,
						...(argsText ? { argsText } : {}),
						at: now,
					});
					break;
				}
				case "tool_execution_end": {
					const startedAt = event.toolCallId ? toolStarts.get(event.toolCallId) : undefined;
					if (event.toolCallId) toolStarts.delete(event.toolCallId);
					const durationMs = startedAt !== undefined ? now - startedAt : undefined;
					options.onToolEvent?.({
						phase: "end",
						toolName: event.toolName,
						conversationId: live.conversationId,
						toolCallId: event.toolCallId,
						...(durationMs !== undefined ? { durationMs } : {}),
						isError: event.isError,
					});
					options.onRunEvent?.({
						type: "tool_end",
						...id,
						toolCallId: event.toolCallId,
						toolName: event.toolName,
						...(durationMs !== undefined ? { durationMs } : {}),
						isError: event.isError,
						at: now,
					});
					break;
				}
				case "agent_start": {
					options.onRunEvent?.({
						type: "run_start",
						...id,
						at: now,
					});
					break;
				}
				case "agent_end": {
					const lastText =
						typeof options.session?.getLastAssistantText === "function"
							? String(options.session.getLastAssistantText() ?? "")
							: lastAssistantText(options.session?.messages);
					if (lastText.trim()) {
						options.onRunEvent?.({
							type: "message",
							...id,
							message: {
								id: `${live.conversationId}:assistant:${now}`,
								role: "assistant",
								content: [{ type: "text", text: lastText }],
								timestamp: now,
							},
							at: now,
						});
					}

					const outcome = lastAssistantOutcome(options.session?.messages);
					options.onRunEvent?.({
						type: "run_end",
						...id,
						at: now,
						text: lastText,
						...outcome,
					});
					break;
				}
				case "message_update": {

					turnTimer.first(now);
					const ame = event.assistantMessageEvent as { type?: unknown; delta?: unknown } | undefined;
					if (ame?.type === "text_delta" && typeof ame.delta === "string" && ame.delta) {
						options.onRunEvent?.({
							type: "message_delta",
							...id,
							delta: ame.delta,
							at: now,
						});
					}
					break;
				}
				case "turn_start": {
					turnTimer.start(now);
					break;
				}
				case "turn_end": {
					turnTimer.end(now);
					break;
				}
			}
		} catch (err) {
			console.error("[core-engine] subscribePluginSessionEvents failed:", err);
		}
	});
	return () => {
		turnTimer.clear();
		unsubscribe?.();
	};
}

const PERSIST_TITLE_MAX_ATTEMPTS = 8;

export async function chatFromPlugin(
	engine: {
		runtimes: Map<string, ClientRuntime>;
		attach(clientId: string, send: (msg: any) => void): Promise<any>;
		isQuiesced(): boolean;
		delivery?: { bindRun(input: ConversationDeliveryBindingInput): void };

		notifyExternalRunning?: (excludeClientId?: string) => void;
	},
	pluginId: string,
	req: PluginChatRequest,
	mode: { newConversation?: boolean } = {},
): Promise<{ conversationId: string; clientId: string; sessionId?: string; runId?: string }> {
	const safe = String(pluginId ?? "plugin").replace(/[^A-Za-z0-9_-]/g, "") || "plugin";
	const acct = String(req?.accountId ?? "default").replace(/[^A-Za-z0-9_-]/g, "") || "default";
	const clientId = `plugin:${safe}:${acct}`;
	const text = String(req?.text ?? "");
	if (!mode.newConversation && !text.trim()) throw new Error("chatFromPlugin: text 为空");
	if (engine.isQuiesced()) throw new QuiesceRejectedError("插件无头调用被拒绝，请等服务器恢复后重试");
	const runId = `pr-${randomUUID()}`;
	const target = String(req?.conversationId ?? "").trim();

	const targetSession = String(req?.sessionId ?? "").trim();

	const applyTitle = (runtime: ClientRuntime, conv: Conversation, attempt = 0): void => {
		const title = String(req.title ?? "").trim();
		if (!title) return;
		const named = conv as unknown as { rename?: (next: string) => void };
		try {
			if (typeof named.rename === "function") named.rename(title);
			else conv.meta.title = title;
		} catch {}
		const sessionFile = conv.meta.sessionFile;
		if (!sessionFile) return;
		const retry = (): void => {
			if (attempt >= PERSIST_TITLE_MAX_ATTEMPTS) return;
			const timer = setTimeout(() => applyTitle(runtime, conv, attempt + 1), 200 * (attempt + 1));
			timer.unref?.();
		};
		try {
			const result = runtime.options.persistSessionTitle?.(sessionFile, title);
			if (result && typeof (result as Promise<unknown>).then === "function") {
				(result as Promise<unknown>).catch(retry);
			}
		} catch {
			retry();
		}
	};

	const markChannel = (runtime: ClientRuntime, conv: Conversation): void => {
		const channel = normalizeChannelName(pluginId);
		if (!channel) return;
		const opened = runtime.options.sessions?.get?.(conv.id);
		const existing = conv.meta.channel ?? channelOfEntries(opened?.getEntries?.());
		conv.meta.channel = channel;
		if (existing === channel) return;
		try {
			opened?.appendCustomEntry?.(CHANNEL_CUSTOM_TYPE, { channel });
		} catch {}
	};

	const ownsChannel = (conv: Conversation): boolean => {
		const channel = normalizeChannelName(pluginId);
		return Boolean(channel) && conv.meta.channel === channel;
	};
	const notifyConversations = (): void => {
		try {
			engine.notifyExternalRunning?.(clientId);
		} catch {}
	};

	const applyAgentProfile = (runtime: ClientRuntime, conv: Conversation): void => {
		if (!Object.prototype.hasOwnProperty.call(req ?? {}, "agentProfile")) return;
		const next = normalizeConversationAgentProfile(req.agentProfile);
		if (sameConversationAgentProfile(conv.meta.agentProfile, next)) return;
		try {
			const target = conv as unknown as { setAgentProfile?: (profile?: typeof next) => void };
			if (typeof target.setAgentProfile === "function") target.setAgentProfile(next);
			else if (next) conv.meta.agentProfile = next;
			else delete conv.meta.agentProfile;
		} catch {}
		const opened = runtime.options.sessions?.get?.(conv.id);
		try {
			opened?.appendCustomEntry?.(AGENT_PROFILE_CUSTOM_TYPE, { profile: next ?? null });
		} catch {}
		try {
			runtime.options.sessions?.replayToolGating?.(conv.id);
		} catch {}
	};
	const bindDelivery = (conv: Conversation) => {
		const spec = normalizeConversationDeliverySpec(req.delivery);
		if (!spec || !engine.delivery) return;
		const input: ConversationDeliveryBindingInput = {
			pluginId,
			conversationId: conv.id,
			...(conv.meta.sessionFile ? { sessionFile: conv.meta.sessionFile } : {}),

			clientId,
			runId,
			spec,
		};
		engine.delivery.bindRun(input);
	};
	const openConv = async (ownerId: string, runtime: ClientRuntime, conv: Conversation) => {

		const owned = ownsChannel(conv);
		if (runtime.registry.activeId() !== conv.id) {
			await runtime.handlers().switchConversation(conv.id);
		}
		await runtime.options.sessions?.ensure(conv);
		applyAgentProfile(runtime, conv);
		markChannel(runtime, conv);
		applyTitle(runtime, conv);

		if (owned && req.model) await applyPluginModel(runtime, conv, req.model);
		if (owned && req.thinkingLevel)
			runtime
				.handlers()
				.setThinking(req.thinkingLevel as Parameters<ReturnType<ClientRuntime["handlers"]>["setThinking"]>[0]);

		bindDelivery(conv);

		notifyConversations();
		const handlers = runtime.handlers();

		if (handlers.submitPrompt) void handlers.submitPrompt({ text, controllerId: clientId });
		else void handlers.prompt(text);
		return {
			conversationId: conv.id,
			clientId: ownerId,
			sessionId: conv.meta.sessionFile ?? conv.id,
			runId,
		};
	};

	if (targetSession) {
		for (const [ownerId, runtime] of engine.runtimes) {
			const conv = runtime.registry.bySessionFile(targetSession);
			if (conv) return openConv(ownerId, runtime, conv);
		}
	}
	let runtime = engine.runtimes.get(clientId);
	if (!runtime) {
		await engine.attach(clientId, () => {});
		runtime = engine.runtimes.get(clientId);
	}
	if (!runtime) throw new Error(`chatFromPlugin: failed to attach client ${clientId}`);

	const localTarget = target ? runtime.registry.get(target) : undefined;
	if (localTarget) return openConv(clientId, runtime, localTarget);

	if (mode.newConversation) {
		if (req.cwd) await runtime.handlers().setCwd(req.cwd);
		let createdId = "";
		await runtime.handlers().newChat(
			undefined,
			false,
			(id) => {
				createdId = id;
			},
			true,
		);
		const created = createdId ? runtime.registry.get(createdId) : undefined;
		if (!created) throw new Error("newChat: 宿主未能创建新对话（可能还没打开项目）");
		await runtime.options.sessions?.ensure(created);
		applyAgentProfile(runtime, created);
		if (req.model) await applyPluginModel(runtime, created, req.model);
		if (req.thinkingLevel) runtime.handlers().setThinking(req.thinkingLevel as any);
		markChannel(runtime, created);
		applyTitle(runtime, created);
		notifyConversations();
		return { conversationId: created.id, clientId, sessionId: created.meta.sessionFile ?? created.id };
	}

	if (targetSession && !runtime.registry.bySessionFile(targetSession)) {
		try {
			await runtime.handlers().switchSession(targetSession);
		} catch {

		}
	}
	const resumed = targetSession ? runtime.registry.bySessionFile(targetSession) : undefined;

	if (req.cwd && !resumed) {
		await runtime.handlers().setCwd(req.cwd);
	}

	const conv =
		resumed ??
		(req.cwd ? runtime.registry.activeConv() : undefined) ??
		runtime.createConversation(req.title ? { title: String(req.title).trim() } : undefined);
	if (runtime.registry.activeId() !== conv.id) {
		await runtime.handlers().switchConversation(conv.id);
	}

	await runtime.options.sessions?.ensure(conv);
	applyAgentProfile(runtime, conv);

	const owned = !resumed || ownsChannel(conv);
	if (owned && req.model) {
		await applyPluginModel(runtime, conv, req.model);
	}
	if (owned && req.thinkingLevel) {
		runtime.handlers().setThinking(req.thinkingLevel as any);
	}
	markChannel(runtime, conv);
	applyTitle(runtime, conv);
	bindDelivery(conv);
	notifyConversations();
	const handlers = runtime.handlers();
	if (handlers.submitPrompt) void handlers.submitPrompt({ text, controllerId: clientId });
	else void handlers.prompt(text);
	return { conversationId: conv.id, clientId, sessionId: conv.meta.sessionFile ?? conv.id, runId };
}

export function newChatFromPlugin(
	engine: {
		runtimes: Map<string, ClientRuntime>;
		attach(clientId: string, send: (msg: any) => void): Promise<any>;
		isQuiesced(): boolean;
		notifyExternalRunning?: (excludeClientId?: string) => void;
	},
	pluginId: string,
	req: PluginNewChatRequest,
): Promise<{ conversationId: string; clientId: string; sessionId?: string }> {
	return chatFromPlugin(engine, pluginId, { ...req, text: "" }, { newConversation: true });
}

export function mcpProjectCwds(runtimes: ReadonlyMap<string, ClientRuntime>): string[] {
	const set = new Set<string>();
	for (const runtime of runtimes.values()) {
		set.add(runtime.cwd);
		for (const conv of runtime.registry.list()) {
			set.add(conv.meta.cwd);
		}
	}
	return [...set];
}

export function refreshMcpProject(runtimes: ReadonlyMap<string, ClientRuntime>, cwd: string): void {
	const key = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);
	const target = key(cwd);
	for (const runtime of runtimes.values()) {
		if (key(runtime.cwd) !== target) continue;
		runtime.options.plugins?.()?.broadcastMcpServers?.(cwd);
		runtime.pushSettings();
	}
}
